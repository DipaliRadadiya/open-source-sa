import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { locales } from "../i18n/routing.js";
import { installDom, loadComponent } from "./support/dom.mjs";
import { gitProviderFromUrl } from "../lib/applications/git-provider-from-url.js";
import { gitProviderFor, providersByAccountId } from "../lib/applications/git-provider.js";
import { providerFromRepositoryUrl } from "../lib/git/provider-from-url.js";
import { createTokenUrl, revokeTokenUrl } from "../lib/git/provider-links.js";
import { providerFieldSchema, providersResponseSchema } from "../lib/schemas/git.js";

installDom();
const { createElement } = await import("react");
const { cleanup, render, screen, fireEvent, act } = await import("@testing-library/react");
const { Providers, ConnectDialog, DisconnectDialog, api } = await loadComponent("tests/support/git-harness.jsx", {
  "@/lib/api/client": "tests/support/git-client-stub.js",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  sonner: "tests/support/sonner-stub.js",
});
const { AccountsCard } = await loadComponent("components/integrations/git/accounts-card.jsx", {
  "@/lib/api/client": "tests/support/git-client-stub.js",
  "@/components/branding-provider": "tests/support/shell-stubs.js",
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
});
afterEach(() => {
  cleanup();
  api.post.mock.resetCalls();
  api.delete.mock.resetCalls();
  globalThis.__toasts = [];
});

const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);

test("the three hosted services are recognised however the URL is written", () => {
  // SCP-style clone addresses lack a scheme, so URL can't parse them directly.
  assert.equal(providerFromRepositoryUrl("https://github.com/owner/repo.git"), "github");
  assert.equal(providerFromRepositoryUrl("git@github.com:owner/repo.git"), "github");
  assert.equal(providerFromRepositoryUrl("github.com/owner/repo"), "github");
  assert.equal(providerFromRepositoryUrl("https://www.gitlab.com/group/repo"), "gitlab");
  assert.equal(providerFromRepositoryUrl("ssh://git@bitbucket.org/team/repo.git"), "bitbucket");
  assert.equal(providerFromRepositoryUrl("HTTPS://GitHub.com/Owner/Repo"), "github");
});

test("unknown hosts and malformed URLs have no Git provider", () => {
  // A custom hostname doesn't identify the Git provider.
  assert.equal(providerFromRepositoryUrl("https://git.example.com/owner/repo.git"), null);
  assert.equal(providerFromRepositoryUrl("https://gitlab.example.com/group/repo"), null);
  assert.equal(providerFromRepositoryUrl("https://github.example.com/owner/repo"), null);
  assert.equal(providerFromRepositoryUrl(""), null);
  assert.equal(providerFromRepositoryUrl(null), null);
  assert.equal(providerFromRepositoryUrl("not a url at all"), null);
});

test("linked sites use their account to identify the Git provider", () => {
  // Linked repositories use owner/repo without a hostname.
  const byId = providersByAccountId([
    { id: 7, provider: "gitlab" },
    { id: 9, provider: "bitbucket" },
  ]);

  assert.equal(
    gitProviderFor({ site_type: "git", git_account_id: 7, repository: "owner/repo" }, byId),
    "gitlab",
  );
  assert.equal(gitProviderFor({ site_type: "git", git_account_id: "9" }, byId), "bitbucket");
  assert.equal(gitProviderFor({ site_type: "git", git_account_id: 99 }, byId), null);
});

test("a public-URL site is named by its address", () => {
  const empty = new Map();
  assert.equal(
    gitProviderFor(
      { site_type: "git", git_account_id: null, repository_url: "https://github.com/o/r" },
      empty,
    ),
    "github",
  );
});

test("a site whose account was deleted claims no provider", () => {
  const byId = providersByAccountId([{ id: 7, provider: "github" }]);
  assert.equal(
    gitProviderFor({ site_type: "git", git_account_id: 7, git_account_missing: true }, byId),
    null,
  );
});

test("only Git sites have a provider", () => {
  assert.equal(
    gitProviderFor({ site_type: "wordpress", repository_url: "https://github.com/o/r" }, new Map()),
    null,
  );
  assert.equal(gitProviderFor(null, new Map()), null);
});

test("accounts without a provider are not in the map", () => {
  const byId = providersByAccountId([{ id: 1 }, { id: null, provider: "github" }, { provider: "gitlab" }]);
  assert.equal(byId.size, 0);
});

test("webhook defaults recognize the three public Git hosts", () => {
  assert.equal(gitProviderFromUrl("https://github.com/owner/repo.git"), "github");
  assert.equal(gitProviderFromUrl("https://gitlab.com/group/sub/project.git"), "gitlab");
  assert.equal(gitProviderFromUrl("https://bitbucket.org/team/repo.git"), "bitbucket");
});

test("webhook defaults recognize HTTPS, SSH and SCP-style clone URLs", () => {
  // The URL constructor cannot parse SCP-style Git addresses.
  assert.equal(gitProviderFromUrl("https://www.github.com/owner/repo"), "github");
  assert.equal(gitProviderFromUrl("git@github.com:owner/repo.git"), "github");
  assert.equal(gitProviderFromUrl("git@bitbucket.org:team/repo.git"), "bitbucket");
  assert.equal(gitProviderFromUrl("ssh://git@gitlab.com/group/project.git"), "gitlab");
  assert.equal(gitProviderFromUrl("https://kris@bitbucket.org/team/repo.git"), "bitbucket");
});

test("unknown or misleading hosts leave the provider unset", () => {
  assert.equal(gitProviderFromUrl("https://git.company.com/group/project.git"), null);
  assert.equal(gitProviderFromUrl("https://gitlab.example.com/group/project.git"), null);
  assert.equal(gitProviderFromUrl("https://codeberg.org/owner/repo.git"), null);
  assert.equal(gitProviderFromUrl("not a url"), null);
  assert.equal(gitProviderFromUrl(""), null);
  assert.equal(gitProviderFromUrl(null), null);
  assert.equal(gitProviderFromUrl(undefined), null);

  assert.equal(gitProviderFromUrl("https://github.com.evil.example/owner/repo"), null);
  assert.equal(gitProviderFromUrl("https://notgithub.com/owner/repo"), null);
});

const gitlabHost = {
  name: "host",
  label: "Self-hosted URL",
  required: false,
  type: "text",
  help: "Only for self-hosted GitLab — the base URL of your instance, for example https://git.example.com. Leave empty for gitlab.com.",
};

test("per-field help survives parsing", () => {
  const parsed = providerFieldSchema.safeParse(gitlabHost);
  assert.equal(parsed.success, true);
  assert.match(parsed.data.help, /self-hosted GitLab/);
});

test("a field without help still parses, and does not invent one", () => {
  const parsed = providerFieldSchema.safeParse({ name: "token", label: "Access token" });
  assert.equal(parsed.success, true);
  // Missing field help lets the form fall back to the provider's token_help.
  assert.equal(parsed.data.help ?? null, null);
});

test("help reaches the form through the full providers response", () => {
  const parsed = providersResponseSchema.safeParse({
    providers: [
      {
        name: "gitlab",
        title: "GitLab",
        token_help: "A personal access token with the read_repository scope.",
        fields: [gitlabHost, { name: "token", label: "Access token", required: true, type: "password" }],
      },
    ],
  });

  assert.equal(parsed.success, true);
  const [provider] = parsed.data.providers;
  assert.match(provider.fields[0].help, /Leave empty for gitlab\.com/);
  assert.equal(provider.fields[1].help ?? null, null);
});

test("a null help is accepted — the backend sends null, not an omitted key", () => {
  const parsed = providerFieldSchema.safeParse({ ...gitlabHost, help: null });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.help, null);
});

test("Bitbucket token links open Atlassian API token settings", () => {
  for (const url of [createTokenUrl("bitbucket"), revokeTokenUrl("bitbucket")]) {
    assert.doesNotMatch(url, /app-passwords/);
    assert.equal(url, "https://id.atlassian.com/manage-profile/security/api-tokens");
  }
});

test("GitHub token links include the required scopes and panel name", () => {
  const url = createTokenUrl("github", null, "Acme Panel");
  assert.match(url, /github\.com\/settings\/tokens\/new/);
  // Reading code requires repo; registering the webhook requires admin:repo_hook.
  assert.match(url, /scopes=repo,admin:repo_hook&/);
  assert.match(url, /description=Acme%20Panel/);
});

test("GitLab token links use the configured host", () => {
  assert.match(createTokenUrl("gitlab", "git.acme.test"), /^https:\/\/git\.acme\.test\//);
  assert.match(createTokenUrl("gitlab", "https://git.acme.test/"), /^https:\/\/git\.acme\.test\//);
  assert.match(createTokenUrl("gitlab"), /^https:\/\/gitlab\.com\//);
  assert.match(revokeTokenUrl("gitlab", "git.acme.test"), /^https:\/\/git\.acme\.test\//);
});

test("an unknown provider gets no link rather than a guess", () => {
  assert.equal(createTokenUrl("nope"), null);
  assert.equal(revokeTokenUrl("nope"), null);
});

test("GitLab token links include the panel name and webhook scopes", () => {
  const url = createTokenUrl("gitlab", null, "Acme Panel");
  assert.match(url, /personal_access_tokens\?name=Acme%20Panel&scopes=api,read_repository$/);
});

test("provider hints mark API scopes in every locale", () => {
  for (const provider of ["github", "gitlab", "bitbucket"]) {
    for (const locale of locales) {
      const value = dictionaries[locale].git?.connect?.[`scopeHint_${provider}`];
      assert.equal(typeof value, "string", `${locale} scopeHint_${provider}`);
      assert.match(value, /<scope>/, `${locale} ${provider}: the scope should be code`);
    }
  }
});

test("obsolete provider help is absent from every locale", () => {
  for (const locale of locales) {
    const ns = dictionaries[locale].git.connect;
    for (const key of ["bitbucketScope", "bitbucketToken", "gitlabLegacy", "back"]) {
      assert.equal(ns[key], undefined, `${locale} still has ${key}`);
    }
  }
});

test("the connection subtitle names the panel in every locale", () => {
  for (const locale of locales) {
    assert.match(
      dictionaries[locale].git.connect.subtitle,
      /\{brand\}/,
      `${locale} subtitle should name the panel`,
    );
  }
});

test("every locale has a change-provider action", () => {
  for (const locale of locales) {
    assert.equal(typeof dictionaries[locale].git.connect.change, "string", `${locale} change`);
  }
});

test("Git provider marks include the light and dark assets in the expected colors", () => {
  const colors = { "gitlab.svg": "#FC6D26", "bitbucket.svg": "#0052CC", "github-white.svg": "#FFFFFF" };
  for (const file of ["github.svg", ...Object.keys(colors)]) {
    const svg = readFileSync(`public/git-providers/${file}`, "utf8");
    const document = new DOMParser().parseFromString(svg, "image/svg+xml");
    assert.equal(document.documentElement.localName, "svg", file);
    if (colors[file]) assert.ok(document.querySelector(`[fill="${colors[file]}"]`), file);
  }
});

const token = { name: "token", label: "Access token", type: "password", required: true };
const github = { name: "github", title: "GitHub", fields: [token] };
const gitlab = { name: "gitlab", title: "GitLab", fields: [token, gitlabHost] };

test("the empty Git card gives viewers a permission explanation and only managers setup steps", () => {
  const { empty, noPermission } = dictionaries.en.git;
  const { rerender } = render(createElement(AccountsCard, { canManage: false }), { wrapper: Providers });
  assert.ok(screen.getByText(empty.title));
  for (const text of [empty.description, empty.stepsTitle, empty.step1, empty.step2, empty.step3]) {
    assert.ok(!screen.queryByText(text), text);
  }
  assert.ok(screen.getByText(noPermission));
  assert.ok(!screen.queryByRole("button"));

  rerender(createElement(AccountsCard, { canManage: true, providers: [github] }));
  assert.equal(screen.queryByText(noPermission), null);
  assert.ok(screen.getByText(empty.step1));
  assert.ok(screen.getByRole("button", { name: "Connect GitHub" }));
});

function connect(initialProvider, props = {}) {
  render(createElement(ConnectDialog, { providers: [github, gitlab], open: true, initialProvider, ...props }), {
    wrapper: Providers,
  });
}

function enterCredentials() {
  fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), { target: { value: "Work" } });
  fireEvent.change(screen.getByLabelText(/Access token/), { target: { value: "  fixture-token  " } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
}

test("GitLab asks for the host before the token and updates the token link as it changes", () => {
  connect(gitlab);
  const host = screen.getByRole("textbox", { name: /Self-hosted URL/ });
  const credential = screen.getByLabelText(/Access token/);
  assert.ok(host.compareDocumentPosition(credential) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(credential.type, "password");
  const link = screen.getByRole("link", { name: "Create a token on GitLab" });
  assert.equal(link.hostname, "gitlab.com");
  fireEvent.change(host, { target: { value: "https://git.example.com" } });
  assert.equal(link.hostname, "git.example.com");
  assert.equal(new URL(link.href).searchParams.get("name"), "Acme Panel");
  assert.ok(screen.getByText("Why api?"));
});

test("pasting a URL into the token field shows a warning that clears on correction", () => {
  connect(github);
  const field = screen.getByLabelText(/Access token/);
  fireEvent.change(field, { target: { value: "https://github.com/example" } });
  assert.ok(screen.getByText(/web address rather than a token/));
  fireEvent.change(field, { target: { value: "fixture-token" } });
  assert.equal(screen.queryByText(/web address rather than a token/), null);
});

test("changing providers clears the draft credentials", () => {
  connect(github);
  fireEvent.change(screen.getByLabelText(/Access token/), { target: { value: "fixture-token" } });
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  assert.ok(screen.getByText(/Acme Panel reads your repositories/));
  fireEvent.click(screen.getByRole("button", { name: /GitLab/ }));
  assert.ok(screen.getByRole("dialog", { name: "Connect GitLab" }));
  assert.equal(screen.getByLabelText(/Access token/).value, "");
});

test("an unknown provider uses its own help without an invented token link", () => {
  connect({ name: "internal", title: "Internal Git", fields: [token], token_help: "Use an organization token." });
  assert.ok(screen.getByText("Use an organization token."));
  assert.equal(screen.queryByRole("link"), null);
});

test("verification prevents duplicate submissions and explains a rejected token", async () => {
  const request = Promise.withResolvers();
  api.post.mock.mockImplementationOnce(() => request.promise);
  connect(github);
  enterCredentials();
  const checking = await screen.findByRole("button", { name: "Checking with GitHub…" });
  assert.equal(checking.disabled, true);
  assert.equal(screen.getByRole("button", { name: "Change" }).disabled, true);
  fireEvent.click(checking);
  assert.equal(api.post.mock.callCount(), 1);
  assert.deepEqual(api.post.mock.calls[0].arguments, ["/integrations/git/accounts", {
    label: "Work", provider: "github", token: "fixture-token",
  }]);
  await act(async () => request.reject({ response: { status: 422 } }));
  assert.ok(screen.getByText(/GitHub rejected this token/));
  assert.equal(screen.getByRole("button", { name: "Connect" }).disabled, false);
});

test("an existing account is returned by its saved name without a success announcement", async () => {
  api.post.mock.mockImplementationOnce(async () => ({ data: { existing: true, git_account: { id: 42, label: "Team" } } }));
  let connected;
  let open = true;
  connect(github, { onAccountConnected: (account) => { connected = account; }, onOpenChange: (next) => { open = next; } });
  await act(async () => enterCredentials());
  assert.equal(open, false);
  assert.deepEqual(connected, { id: 42, label: "Team", provider: "github" });
  assert.deepEqual(globalThis.__toasts, [{ kind: "info", message: "This git account is already connected as “Team”." }]);
});

test("disconnect warns that the provider token remains valid and lets the user cancel", () => {
  const account = { id: 7, label: "Work", provider: "gitlab", provider_title: "GitLab", host: "git.example.com" };
  let open = true;
  render(createElement(DisconnectDialog, { account, open, onOpenChange: (next) => { open = next; } }), { wrapper: Providers });
  assert.ok(screen.getByRole("alertdialog", { name: "Disconnect Work?" }));
  assert.ok(screen.getByText(/token stays valid on GitLab/));
  assert.equal(screen.getByRole("link", { name: "Manage your GitLab tokens" }).hostname, "git.example.com");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(open, false);
  assert.equal(api.delete.mock.callCount(), 0);
});
