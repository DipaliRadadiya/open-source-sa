/*
 * QA 30 Nov: a mistyped public repository URL got no answer until Create, and then the server's
 * message for a self-hosted GitLab address ("…for the self-hosted instance"). The form already had
 * repositoryUrlProblem(); nothing called it.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { siteTypeSchema } = await import("../lib/schemas/application.js");
const messages = JSON.parse(readFileSync("messages/en.json", "utf8"));
let harness;
before(async () => {
  harness = await loadComponent("tests/support/create-form-harness.jsx", {
    "@/lib/api/docker": "tests/support/docker-api-stub.js",
    "@/lib/api/applications": "tests/support/applications-api-stub.js",
    "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
    "next/navigation": "tests/support/next-navigation-stub.js",
  });
});
after(() => cleanup());

const GIT = siteTypeSchema.parse({
  name: "git",
  title: "From Git repo",
  method: "git",
  fields: [
    { name: "git_source", label: "Source", type: "select", required: true, default: "public_url", options: [{ value: "account", label: "Account" }, { value: "public_url", label: "Public URL" }] },
    { name: "repository_url", label: "Repository URL", type: "url", depends_on: "git_source" },
    { name: "branch", label: "Branch", type: "select", required: true },
  ],
});

async function urlInput() {
  cleanup();
  render(createElement(harness.CreateFormHarness, { messages, siteTypes: [GIT], initialType: "git", initialName: "qa-git", systemUsers: [{ id: 1, username: "qa-git" }] }));
  const label = await screen.findByText(messages.applications.usePublicUrl ?? "Use a public repository URL").catch(() => null);
  if (label) fireEvent.click(label);
  return waitFor(() => {
    const input = document.querySelector('input[name="repository_url"]');
    assert.ok(input, "no repository URL field");
    return input;
  });
}

for (const [value, key] of [
  ["not a url", "repositoryUrlMalformed"],
  ["git@github.com:octocat/Spoon-Knife.git", "repositoryUrlNotHttps"],
]) {
  test(`"${value}" is answered on the field when it loses focus`, async () => {
    const input = await urlInput();
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    await waitFor(() => assert.ok(screen.getByText(messages.applications.form[key])));
    // Still there once the form's own blur validation has run.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(screen.getByText(messages.applications.form[key]));
  });
}

test("a good https URL gets no message", async () => {
  const input = await urlInput();
  fireEvent.change(input, { target: { value: "https://github.com/octocat/Spoon-Knife" } });
  fireEvent.blur(input);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(screen.queryByText(messages.applications.form.repositoryUrlMalformed), null);
  assert.equal(screen.queryByText(messages.applications.form.repositoryUrlNotHttps), null);
});
