import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, before, beforeEach, test } from "node:test";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
const d = messages.applications.domains;
const { ssl } = d;
const alias = { id: 5, domain: "shop.example.com", type: "alias", dns_verified: true };
const active = {
  status: "active",
  type: "letsencrypt",
  type_title: "Let's Encrypt",
  domains: [alias.domain],
  renewable: true,
  force_https: false,
};

let DomainHarness;
before(async () => {
  ({ DomainHarness } = await loadComponent("tests/support/domains-ssl-harness.jsx", {
    "@/lib/api/client": "tests/support/domains-ssl-client-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
    sonner: "tests/support/sonner-stub.js",
  }));
});
beforeEach(() => {
  globalThis.__domainsApi = {};
  globalThis.__toasts = [];
});
afterEach(cleanup);

const mount = (props) => render(createElement(DomainHarness, { messages, ...props }));
const button = (name) => screen.getByRole("button", { name });

async function openAction(name) {
  fireEvent.keyDown(button(d.rowActions), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
  return within(await screen.findByRole("alertdialog"));
}

test("viewers can verify DNS but cannot add or change domains", async () => {
  const response = Promise.withResolvers();
  const requests = [];
  globalThis.__domainsApi.post = (url) => {
    requests.push(url);
    return response.promise;
  };
  mount({ domains: [alias], canManage: false });
  assert.equal(screen.queryByRole("button", { name: d.add.action }), null);
  assert.equal(screen.queryByRole("button", { name: d.rowActions }), null);
  fireEvent.click(button(d.dns.verify));
  assert.equal(button(d.dns.verify).disabled, true);
  assert.deepEqual(requests, ["/applications/3/domains/shop.example.com/verify"]);
  await act(async () => response.resolve({ data: { domain: { dns_verified: true } } }));
  assert.equal(button(d.dns.verify).disabled, false);
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: d.toast.verified.replace("{domain}", alias.domain) }]);
});

test("a covered name without verified DNS is not presented as secured", () => {
  mount({ domains: [{ ...alias, dns_verified: false }], secured: true, certificate: active });
  assert.ok(screen.getByText(d.sslRow.coveredNotPointing));
  assert.equal(screen.queryByText(d.sslRow.secured), null);
  assert.equal(screen.queryByRole("link", { name: d.openSite }), null);
});

test("an untrusted certificate warns visitors without downgrading the site link to HTTP", () => {
  mount({ domains: [alias], certificate: { ...active, trusted: false }, secured: true });
  assert.ok(screen.getByText(d.sslRow.untrusted));
  assert.equal(screen.queryByText(d.sslRow.secured), null);
  assert.equal(screen.getByRole("link", { name: d.openSite }).href, "https://shop.example.com/");
});

test("removing a covered alias warns that renewal will stop for every name", async () => {
  mount({ domains: [alias], certificate: active, canManage: true });
  const dialog = await openAction(d.remove);
  assert.ok(dialog.getByText(d.removeConfirm.title.replace("{domain}", alias.domain)));
  assert.ok(dialog.getByText(d.removeConfirm.onCertificate));
  fireEvent.click(dialog.getByRole("button", { name: d.cancel }));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.ok(button(d.rowActions));
});

test("promoting an uncovered alias shows both names and the certificate warning", async () => {
  const primary = { id: 1, domain: "example.com", type: "primary", dns_verified: true };
  mount({ domains: [primary, alias], certificate: { ...active, domains: [primary.domain] }, canManage: true });
  const dialog = await openAction(d.makePrimary);
  assert.ok(dialog.getByText(primary.domain));
  assert.ok(dialog.getByText(alias.domain));
  assert.ok(dialog.getByText(d.promote.notOnCertificate.replace("{domain}", alias.domain)));
});

test("viewers see the browser warning and coverage count without certificate controls", () => {
  mount({ initialCertificate: { ...active, trusted: false }, canManage: false });
  assert.ok(screen.getByText(ssl.untrusted));
  assert.ok(screen.getByText("1 of 1 on the certificate"));
  assert.equal(screen.queryByText(/1 of 1 secured/), null);
  assert.equal(screen.queryByRole("switch"), null);
  assert.equal(screen.queryByRole("button", { name: ssl.remove }), null);
  assert.equal(screen.queryByRole("button", { name: ssl.reissue }), null);
});

test("missing and stale names are listed once and only covered names have visit links", () => {
  mount({
    canManage: true,
    initialCertificate: {
      ...active,
      domains: [alias.domain, "old.example.com"],
      missing_domains: ["new.example.com"],
      stale_domains: ["old.example.com"],
    },
  });
  const names = screen.getAllByRole("listitem");
  assert.equal(names.length, 3);
  assert.match(screen.getByText(ssl.nameMissing).closest("li").textContent, /new\.example\.com/);
  assert.match(screen.getByText(ssl.nameStale).closest("li").textContent, /old\.example\.com/);
  assert.equal(screen.getByRole("link").href, "https://shop.example.com/");
  assert.ok(screen.getByText("1 of 2 secured"));
  assert.ok(screen.getByText(ssl.coverageGap));
  assert.ok(button(ssl.reissue));
});

test("password protection explains the redirect without changing the saved HTTPS switch", () => {
  mount({ canManage: true, initialCertificate: { ...active, https_forced: true, https_forced_by: "password_protection" } });
  assert.equal(screen.getByRole("switch").getAttribute("aria-checked"), "false");
  assert.ok(screen.getByText(ssl.forcedByPassword));
  assert.equal(screen.queryByText(ssl.forceHttpsHint), null);
});

test("an expired certificate offers to turn off forced HTTPS and reports a failed change", async () => {
  const requests = [];
  globalThis.__domainsApi.put = async (...args) => {
    requests.push(args);
    throw { response: { status: 500, data: {} } };
  };
  mount({ canManage: true, initialCertificate: { ...active, expired: true, force_https: true } });
  assert.ok(screen.getByText(ssl.expiredForcedHttps));
  fireEvent.click(button(ssl.turnOffForceHttps));
  await waitFor(() => assert.deepEqual(globalThis.__toasts, [{ kind: "error", message: ssl.forceHttpsFailed }]));
  assert.deepEqual(requests, [["/applications/3/certificate/force-https", { force_https: false }]]);
  assert.equal(screen.getByRole("switch").getAttribute("aria-checked"), "true");
  assert.equal(button(ssl.turnOffForceHttps).disabled, false);
});

test("a rate limit disables only Let's Encrypt and leaves alternative methods available", async () => {
  mount({ canManage: true, initialCertificate: { ...active, status: "failed", reason: "rate_limited" } });
  assert.ok(screen.getByText(ssl.rateLimited));
  assert.ok(button(ssl.remove));
  fireEvent.click(button(ssl.reissue));
  const method = screen.getByRole("combobox");
  assert.equal(method.textContent, ssl.method_self_signed);
  fireEvent.keyDown(method, { key: "Enter" });
  const letsEncrypt = await screen.findByRole("option", { name: ssl.method_letsencrypt });
  assert.equal(letsEncrypt.getAttribute("aria-disabled"), "true");
  for (const name of [ssl.method_self_signed, ssl.method_custom]) {
    assert.notEqual(screen.getByRole("option", { name }).getAttribute("aria-disabled"), "true");
  }
});

test("removing a certificate requires confirmation and treats a missing certificate as already removed", async (t) => {
  const requests = [];
  globalThis.__domainsApi.delete = async (url) => {
    requests.push(url);
    throw { response: { status: 404 } };
  };
  mount({ canManage: true, initialCertificate: active });
  fireEvent.click(button(ssl.remove));
  const dialog = within(screen.getByRole("alertdialog", { name: ssl.removeTitle }));
  assert.ok(dialog.getByText("Falls back to plain HTTP"));
  assert.deepEqual(requests, []);
  // Advance past the dialog's accidental double-click guard.
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 500);
  fireEvent.click(dialog.getByRole("button", { name: ssl.remove }));
  assert.ok(await screen.findByText(ssl.none));
  assert.equal(screen.queryByRole("alertdialog"), null);
  assert.deepEqual(requests, ["/applications/3/certificate"]);
  assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: ssl.removedAlready }]);
});
