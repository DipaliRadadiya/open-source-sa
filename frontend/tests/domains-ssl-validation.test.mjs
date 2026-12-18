import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locales } from "../i18n/routing.js";
import {
  initialDomainMode,
  ipToLabel,
  temporaryDomain,
  toDomainLabel,
} from "../lib/applications/temporary-domain.js";
import { splitDomain } from "../lib/format/domain.js";
import {
  applicationSchema,
  isValidApplicationDomain,
  suggestApplicationDomain,
} from "../lib/schemas/application.js";
import { addDomainFormSchema, certificateSchema } from "../lib/schemas/domain.js";

const IP = "203.0.113.10";

test("accepts hostnames the application can serve", () => {
  for (const domain of [
    "example.com",
    "app.example.com",
    "EXAMPLE.COM",
    "site.203-0-113-10.nip.io",
    "xn--bcher-kva.example",
  ]) {
    assert.equal(isValidApplicationDomain(domain), true, domain);
  }
});

test("rejects URLs, paths, ports, and malformed labels", () => {
  for (const domain of [
    "",
    "localhost",
    "https://example.com",
    "example.com/path",
    "example.com:8080",
    "-app.example.com",
    "app-.example.com",
    "app_name.example.com",
    "example.com.",
  ]) {
    assert.equal(isValidApplicationDomain(domain), false, domain);
  }
});

test("offers a safe hostname for pasted URLs without changing valid input", () => {
  assert.equal(
    suggestApplicationDomain("https://Example.com/path?preview=1"),
    "example.com",
  );
  assert.equal(suggestApplicationDomain("example.com/path"), "example.com");
  assert.equal(suggestApplicationDomain("EXAMPLE.COM"), "example.com");
  assert.equal(suggestApplicationDomain("example.com"), null);
  assert.equal(suggestApplicationDomain("not a domain"), null);
});

function fieldError(values, field) {
  const result = addDomainFormSchema.safeParse(values);
  if (result.success) return null;
  return result.error.issues.find((i) => i.path[0] === field)?.message ?? null;
}

test("a redirect target must be a full http(s) address", () => {
  // Laravel's URL validator requires a scheme.
  const base = { domain: "ok.example.com", type: "redirect", redirect_status: 301 };
  assert.equal(fieldError({ ...base, redirect_to: "example.com" }, "redirect_to"), "redirectTargetUrl");
  assert.equal(fieldError({ ...base, redirect_to: "banana" }, "redirect_to"), "redirectTargetUrl");
  // A javascript: URL parses successfully but isn't safe in a redirect directive.
  assert.equal(fieldError({ ...base, redirect_to: "javascript:alert(1)" }, "redirect_to"), "redirectTargetUrl");
  assert.equal(fieldError({ ...base, redirect_to: "data:text/html,x" }, "redirect_to"), "redirectTargetUrl");

  assert.equal(fieldError({ ...base, redirect_to: "https://ok.example.com" }, "redirect_to"), null);
  assert.equal(fieldError({ ...base, redirect_to: "http://ok.example.com/path" }, "redirect_to"), null);

  assert.equal(fieldError({ ...base, redirect_to: "" }, "redirect_to"), "redirectTargetRequired");

  assert.equal(
    fieldError({ domain: "ok.example.com", type: "alias", redirect_to: "", redirect_status: 301 }, "redirect_to"),
    null,
  );
});

test("the domain form enforces the server limit of 253 characters", () => {
  const long = "a".repeat(250) + ".com";
  assert.equal(fieldError({ domain: long, type: "alias", redirect_status: 301 }, "domain"), "hostnameTooLong");
  assert.equal(fieldError({ domain: "ok.example.com", type: "alias", redirect_status: 301 }, "domain"), null);
});

const firstError = (domain) => {
  const r = addDomainFormSchema.safeParse({ domain, type: "alias" });
  return r.success ? null : r.error.issues[0].message;
};

test("a label over 63 characters is refused in the form with its own message", () => {
  assert.equal(firstError("a".repeat(64) + ".example.com"), "hostnameLabelTooLong");
  assert.equal(firstError("a".repeat(63) + ".example.com"), null);
  assert.equal(firstError("https://x.example.com/"), "hostnameInvalid");
  assert.equal(firstError("EXAMPLE.com"), null);
});

test("splitting a hostname keeps the registrable domain together", () => {
  assert.deepEqual(splitDomain("a-very-long-subdomain.example.com"), {
    head: "a-very-long-subdomain",
    tail: ".example.com",
  });
  assert.deepEqual(splitDomain("staging.wordpress.203-0-113-73.nip.io"), {
    head: "staging.wordpress.203-0-113-73",
    tail: ".nip.io",
  });
});

test("a two-part suffix keeps the name, not just the suffix", () => {
  assert.deepEqual(splitDomain("shop.example.co.uk"), {
    head: "shop",
    tail: ".example.co.uk",
  });
  assert.deepEqual(splitDomain("a.b.example.com.au"), {
    head: "a.b",
    tail: ".example.com.au",
  });
  assert.deepEqual(splitDomain("example.co.uk"), { head: "", tail: "example.co.uk" });
  assert.deepEqual(splitDomain("Shop.Example.CO.UK").tail, ".Example.CO.UK");
});

test("a short domain is left whole", () => {
  assert.deepEqual(splitDomain("example.com"), { head: "", tail: "example.com" });
  assert.deepEqual(splitDomain("localhost"), { head: "", tail: "localhost" });
});

test("nothing in, nothing out", () => {
  assert.deepEqual(splitDomain(""), { head: "", tail: "" });
  assert.deepEqual(splitDomain(null), { head: "", tail: "" });
  assert.deepEqual(splitDomain(undefined), { head: "", tail: "" });
  assert.deepEqual(splitDomain("   "), { head: "", tail: "" });
});

test("head and tail always rebuild the original", () => {
  for (const domain of [
    "example.com",
    "www.example.com",
    "a.b.c.d.example.co.uk",
    "prestashop.203-0-113-73.nip.io",
    "shop.example.co.uk",
    "example.co.uk",
    "localhost",
  ]) {
    const { head, tail } = splitDomain(domain);
    assert.equal(head + tail, domain, domain);
  }
});

test("a server with an IPv4 address defaults to a temporary domain", () => {
  assert.equal(initialDomainMode({ serverIp: IP }), "temporary");
});

test("a server without a usable address defaults to a custom domain", () => {
  assert.equal(initialDomainMode({ serverIp: null }), "own");
  assert.equal(initialDomainMode({ serverIp: "" }), "own");
  assert.equal(initialDomainMode({ serverIp: "not-an-ip" }), "own");
  // temporaryDomain can't build a nip.io label from IPv6.
  assert.equal(initialDomainMode({ serverIp: "2a01:4f8::1" }), "own");
  assert.equal(initialDomainMode({}), "own");
  assert.equal(initialDomainMode(), "own");
});

test("a prefilled site name does not change the initial domain mode", () => {
  assert.equal(
    initialDomainMode({ prefilledName: "phpmyadmin", serverIp: IP }),
    initialDomainMode({ serverIp: IP }),
  );
  assert.equal(
    initialDomainMode({ prefilledName: "", serverIp: IP }),
    initialDomainMode({ serverIp: IP }),
  );
});

test("a plain name becomes the label it looks like", () => {
  assert.equal(toDomainLabel("myblog"), "myblog");
  assert.equal(toDomainLabel("My Blog"), "my-blog");
  assert.equal(toDomainLabel("  Shop 2024  "), "shop-2024");
});

test("punctuation collapses instead of producing double or edge hyphens", () => {
  assert.equal(toDomainLabel("My   Blog!!!"), "my-blog");
  assert.equal(toDomainLabel("...leading and trailing..."), "leading-and-trailing");
  assert.equal(toDomainLabel("a_b.c"), "a-b-c");
});

test("accents are folded rather than dropped to hyphens", () => {
  assert.equal(toDomainLabel("Café"), "cafe");
  assert.equal(toDomainLabel("Münster"), "munster");
});

test("a name with nothing usable in it yields no label", () => {
  for (const name of ["", "   ", "!!!", "。。。", null, undefined]) {
    assert.equal(toDomainLabel(name), "");
  }
});

test("a label is cut to 63 characters and never ends on a hyphen", () => {
  const label = toDomainLabel("a".repeat(70));
  assert.equal(label.length, 63);

  // Truncation can leave a trailing hyphen, which is invalid in a DNS label.
  const cut = toDomainLabel(`${"a".repeat(62)} tail`);
  assert.equal(cut.endsWith("-"), false);
  assert.ok(cut.length <= 63);
});

test("the IP is written with dashes, matching the panel's own hostname", () => {
  assert.equal(ipToLabel(IP), "203-0-113-10");
  assert.equal(ipToLabel("10.0.0.1"), "10-0-0-1");
});

test("anything that is not an IPv4 gives no host part", () => {
  for (const ip of ["", null, "not-an-ip", "2001:db8::1", "203.0.113"]) {
    assert.equal(ipToLabel(ip), "");
  }
});

test("name and IP together make the domain", () => {
  assert.equal(temporaryDomain("My Blog", IP), "my-blog.203-0-113-10.nip.io");
});

test("with no name yet the domain is still complete, using the default label", () => {
  assert.equal(temporaryDomain("", IP), "site.203-0-113-10.nip.io");
  assert.equal(temporaryDomain("!!!", IP), "site.203-0-113-10.nip.io");
  assert.equal(temporaryDomain(null, IP), "site.203-0-113-10.nip.io");
});

test("a name replaces the default rather than joining it", () => {
  assert.equal(temporaryDomain("blog", IP), "blog.203-0-113-10.nip.io");
});

test("the caller can name the fallback, and a useless one is refused", () => {
  assert.equal(temporaryDomain("", IP, { fallbackLabel: "demo" }), "demo.203-0-113-10.nip.io");
  assert.equal(temporaryDomain("", IP, { fallbackLabel: "!!!" }), null);
});

test("without an address there is no domain at all", () => {
  assert.equal(temporaryDomain("blog", null), null);
  assert.equal(temporaryDomain("blog", "not-an-ip"), null);
  assert.equal(temporaryDomain("", null), null);
});

test("the certificate keeps the API's trusted flag, and null stays 'not known'", () => {
  assert.equal(certificateSchema.parse({ trusted: false }).trusted, false);
  assert.equal(certificateSchema.parse({ trusted: true }).trusted, true);
  assert.equal(certificateSchema.parse({ trusted: null }).trusted, null);
  assert.equal(certificateSchema.parse({}).trusted, undefined);
});

test("the certificate keeps https_forced and https_forced_by, and old answers without them still parse", () => {
  const cert = certificateSchema.parse({ force_https: false, https_forced: true, https_forced_by: "password_protection" });
  assert.equal(cert.force_https, false);
  assert.equal(cert.https_forced_by, "password_protection");
  assert.equal(certificateSchema.parse({ force_https: true }).https_forced_by, undefined);
});

test("the application list preserves an untrusted certificate flag", () => {
  const base = { id: 1, name: "a", site_type: "php", status: "active" };
  assert.equal(applicationSchema.parse({ ...base, certificate_trusted: false }).certificate_trusted, false);
});

const dictionaries = locales.map((locale) => ({
  locale,
  applications: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).applications,
}));
const english = dictionaries.find(({ locale }) => locale === "en").applications.domains;

test("the DNS note promises HTTPS only when there is no certificate yet", () => {
  assert.match(english.add.dnsNote, /HTTPS can be issued/);
  assert.doesNotMatch(english.add.dnsNoteSecured, /HTTPS/);
});

test("certificate notices preserve the current certificate and new domain in every language", () => {
  const notices = [
    ["add", "certNotice", "{current}"],
    ["toast", "addedNeedsReissue", "{domain}"],
    ["toast", "addedNeedsUpload", "{domain}"],
    ["add", "dnsNoteSecured"],
    ["add", "certUploadedNotice"],
    ["add", "certNoticeForceHttps"],
  ];
  for (const { locale, applications } of dictionaries) {
    for (const [group, key, token] of notices) {
      const value = applications.domains[group][key];
      assert.ok(typeof value === "string" && value.trim(), `${locale}: ${group}.${key}`);
      if (token) assert.ok(value.includes(token), `${locale}: ${key} must keep ${token}`);
    }
  }
});

test("partial dry runs name the excluded domains and rate limits explain the alternative", () => {
  for (const { locale, applications } of dictionaries) {
    const { ssl } = applications.domains;
    assert.ok(ssl.dryRunPartial.includes("{names}") && ssl.rateLimitedMethod, locale);
  }
});

test("every language explains a stalled certificate check", () => {
  for (const { locale, applications } of dictionaries) {
    assert.ok(applications.domains.ssl.dryRunStalled, locale);
  }
});

test("password protection explains its HTTPS redirect in both settings screens", () => {
  for (const { locale, applications } of dictionaries) {
    assert.ok(applications.domains.ssl.forcedByPassword?.trim(), locale);
    assert.ok(applications.security.goodToKnow?.trim(), locale);
    assert.ok(applications.security.httpsRedirect?.includes("https://"), locale);
  }
});

test("every language distinguishes certificate coverage from verified DNS", () => {
  for (const { locale, applications } of dictionaries) {
    assert.ok(applications.domains.sslRow.coveredNotPointing, locale);
  }
});

test("untrusted certificate warnings are translated in the tab, card and domain rows", () => {
  for (const { locale, applications } of dictionaries) {
    for (const [group, key] of [
      ["ssl", "untrusted"],
      ["ssl", "namesCountUntrusted"],
      ["sslRow", "untrusted"],
      ["tabs", "untrusted"],
    ]) {
      const value = applications.domains[group]?.[key];
      assert.ok(typeof value === "string" && value.trim(), `${locale} ${group}.${key}`);
      if (locale !== "en") assert.notEqual(value, english[group][key], `${locale} ${group}.${key}`);
    }
  }
});
