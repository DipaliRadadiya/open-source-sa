import assert from "node:assert/strict";
import { afterEach, before, beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { locales } from "../i18n/routing.js";
import { workerSchema, workerFormSchema, WORKER_FORM_DEFAULTS } from "../lib/schemas/worker.js";
import { conflictingKind, workerKinds } from "../lib/applications/worker-kind.js";
import { installDom, loadComponent } from "./support/dom.mjs";

installDom();
const { createElement } = await import("react");
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");

const dictionaries = new Map(locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]));
const messages = dictionaries.get("en");
const w = messages.applications.workers;

test("worker responses retain advanced supervisor settings", () => {
  const parsed = workerSchema.parse({
    id: 1, name: "queue", command: "php artisan queue:work", kind: "queue",
    processes: 1, running: 1, state: "running", auto_restart: true,
    restart_on_deploy: true, enabled: true,
    user: "deploy", effective_user: "deploy",
    log_file: "/var/log/queue.log", log_level: "info",
    extra_config: 'environment=APP_ENV="production"', auto_start: true,
  });
  for (const key of ["user", "effective_user", "log_file", "log_level", "extra_config", "auto_start"]) {
    assert.ok(parsed[key] !== undefined, `${key} was stripped`);
  }
});

const base = { ...WORKER_FORM_DEFAULTS, name: "queue", command: "php artisan queue:work" };

test("an unset user and log level inherit the application defaults", () => {
  const values = workerFormSchema.parse(base);
  assert.equal(values.user, "");
  assert.equal(values.log_level, "");
  assert.equal(values.auto_start, true);
});

test("the worker form rejects invalid accounts, relative log paths and unknown log levels", () => {
  assert.throws(() => workerFormSchema.parse({ ...base, user: "Deploy User" }));
  assert.throws(() => workerFormSchema.parse({ ...base, log_file: "relative/path.log" }));
  assert.throws(() => workerFormSchema.parse({ ...base, log_level: "verbose" }));
  assert.doesNotThrow(() => workerFormSchema.parse({ ...base, user: "deploy", log_file: "/var/log/q.log", log_level: "debug" }));
});

const codes = (values) => {
  const result = workerFormSchema.safeParse(values);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

test("worker names allow up to 60 characters", () => {
  assert.deepEqual(codes({ ...base, name: "n".repeat(60) }), []);
  assert.ok(codes({ ...base, name: "n".repeat(61) }).includes("max60"));
});

test("worker commands allow up to 500 characters", () => {
  assert.deepEqual(codes({ ...base, command: "c".repeat(500) }), []);
  assert.ok(codes({ ...base, command: "c".repeat(501) }).includes("max500"));
});

test("a command may not contain parentheses", () => {
  for (const command of ["run (thing)", "php artisan x(y", "php artisan x)y"]) {
    assert.ok(codes({ ...base, command }).includes("shellMetacharacters"), command);
  }
  assert.deepEqual(codes({ ...base, command: "php artisan queue:work --tries=3" }), []);
});

test("the validation error lists the forbidden shell characters", () => {
  const error = messages.validation.shellMetacharacters;
  for (const char of ["|", ";", "&", "`", "$", "<", ">", "(", ")"]) {
    assert.ok(error.includes(char), `the error never mentions ${char}`);
  }
  assert.ok(!messages.applications.workers.form.commandHint.includes("|"));
});

test("a working directory is a path inside the site, on one line", () => {
  assert.deepEqual(codes({ ...base, directory: "/srv/app/".padEnd(255, "x") }), []);
  assert.ok(codes({ ...base, directory: "x".repeat(256) }).includes("max255"));
  assert.ok(codes({ ...base, directory: "/srv/app/../../etc" }).includes("noTraversal"));
  assert.ok(codes({ ...base, directory: "/srv/app\nuser=root" }).includes("noLineBreaks"));
});

test("the stop timeout is limited to 600 seconds", () => {
  assert.deepEqual(codes({ ...base, stop_wait_seconds: 600 }), []);
  assert.ok(codes({ ...base, stop_wait_seconds: 601 }).includes("max600"));
});

test("extra config may not open a second program block", () => {
  // Extra config is appended verbatim, so a section header could define an unmanaged program.
  assert.ok(
    codes({ ...base, extra_config: "[program:secret]\ncommand=/bin/sh" }).includes("noSectionHeader"),
  );
  // The template sets PATH, and supervisord rejects duplicate environment keys.
  assert.ok(codes({ ...base, extra_config: 'environment=APP_ENV="production"' }).includes("noEnvironmentLine"));
  assert.deepEqual(codes({ ...base, extra_config: "startsecs=5" }), []);
});

test("a log file is an absolute path, with no traversal and no second line", () => {
  assert.ok(codes({ ...base, log_file: "/var/log/../../etc/passwd" }).includes("noTraversalPath"));
  assert.ok(codes({ ...base, log_file: "/var/log/q.log\nuser=root" }).includes("noLineBreaks"));
  assert.deepEqual(codes({ ...base, log_file: "/var/log/q.log" }), []);
});

test("directory and file traversal errors have distinct messages", () => {
  assert.equal(messages.validation.noTraversal, "Folders cannot contain ..");
  assert.ok(messages.validation.noTraversalPath);
});

test("a starting worker keeps its state instead of falling back to stopped", () => {
  const base = { id: 1, name: "q", command: "php artisan queue:work", processes: 2, running: 0, auto_restart: true, restart_on_deploy: true, enabled: true };
  assert.equal(workerSchema.parse({ ...base, state: "starting" }).state, "starting");
  assert.equal(workerSchema.parse({ ...base, state: "backoff" }).state, "stopped");
});

const preset = (kind) => ({ key: kind, kind });

const LARAVEL = [preset("queue"), preset("horizon"), preset("custom")];
const CRAFT = [preset("queue"), preset("custom")];
const NODE = [preset("custom")];

test("each site type offers exactly what its presets do", () => {
  assert.deepEqual(workerKinds(LARAVEL), ["queue", "horizon", "custom"]);
  assert.deepEqual(workerKinds(CRAFT), ["queue", "custom"]);
  assert.deepEqual(workerKinds(NODE), ["custom"]);
});

test("the kind picker preserves preset order", () => {
  assert.deepEqual(workerKinds([preset("custom"), preset("queue")]), ["custom", "queue"]);
});

test("a kind the site no longer suggests is still offered while a worker has it", () => {
  // An imported worker can have a kind the detected framework doesn't offer.
  assert.deepEqual(workerKinds(NODE, "queue"), ["custom", "queue"]);
  assert.deepEqual(workerKinds(LARAVEL, "queue"), ["queue", "horizon", "custom"]);
});

test("a failed presets read does not empty the control it is editing", () => {
  // A failed preset lookup returns an empty list.
  assert.deepEqual(workerKinds([], "horizon"), ["horizon"]);
  assert.deepEqual(workerKinds([]), []);
});

test("malformed presets are skipped rather than rendered", () => {
  assert.deepEqual(workerKinds([{ key: "x" }, null, preset("custom")]), ["custom"]);
});

test("queue workers and Horizon conflict with each other but not with custom workers", () => {
  assert.deepEqual(
    workerKinds([{ kind: "queue" }, { kind: "horizon" }, { kind: "custom" }]),
    ["queue", "horizon", "custom"],
  );

  const queue = [{ id: 1, kind: "queue" }];
  assert.equal(conflictingKind("horizon", queue), "queue");
  assert.equal(conflictingKind("queue", [{ id: 1, kind: "horizon" }]), "horizon");
  assert.equal(conflictingKind("custom", queue), null);
  assert.equal(conflictingKind("queue", []), null);
  assert.equal(conflictingKind("horizon", []), null);
});

test("worker validation errors are translated for every locale", () => {
  const codes = ["max60", "max600", "max500", "max255", "noTraversal", "noTraversalPath",
    "noSectionHeader", "noLineBreaks", "shellMetacharacters"];
  for (const [locale, { validation }] of dictionaries) {
    for (const code of codes) assert.ok(validation[code], `${locale} has no message for ${code}`);
    assert.equal(validation.max300, undefined, `${locale} still carries max300`);
  }
});

test("each worker kind has a label and conflicts have an explanation", () => {
  for (const [locale, dictionary] of dictionaries) {
    const { form } = dictionary.applications.workers;
    assert.ok(form.kind && form.kindHint, locale);
    for (const kind of ["queue", "horizon", "custom"]) assert.ok(form.kinds?.[kind], `${locale} ${kind}`);
    assert.ok(form.conflict?.queue && form.conflict?.horizon, locale);
  }
});

test("each locale has a fallback command placeholder", () => {
  for (const [locale, dictionary] of dictionaries) assert.ok(dictionary.applications.workers.form.commandPlaceholder, locale);
});

test("each locale explains why worker logs are unavailable", () => {
  for (const [locale, dictionary] of dictionaries) assert.ok(dictionary.applications.workers.actions.viewLogsNoPermission, locale);
});

test("path and account validation messages are available in every locale", () => {
  for (const [locale, { validation }] of dictionaries) assert.ok(validation.absolutePath && validation.invalidUser, locale);
});

test("the worker name placeholder does not imply a specific worker kind", () => {
  for (const [locale, dictionary] of dictionaries) {
    const { form } = dictionary.applications.workers;
    assert.doesNotMatch(form.namePlaceholder, /queue|horizon|cola|file|キュー|क्यू/i, locale);
    assert.ok(!("userPlaceholder" in form), locale);
  }
});

test("worker examples avoid a duplicate environment and edits take effect immediately", () => {
  for (const [locale, dictionary] of dictionaries) {
    const { form, edit } = dictionary.applications.workers;
    assert.doesNotMatch(form.extraConfigPlaceholder, /^\s*environment\s*=/m, locale);
    assert.doesNotMatch(edit.subtitle, /next time|próxima vez|nächste Mal|prochain|次回|следующем|अगली बार/i, locale);
  }
});

test("starting workers have a state label and a named progress message", () => {
  for (const [locale, dictionary] of dictionaries) {
    const workers = dictionary.applications.workers;
    assert.ok(workers.state.starting, locale);
    assert.match(workers.toast.stillStarting, /\{name\}/, locale);
  }
});

let CreateWorkerDialog, EditWorkerDialog, WorkerHarness;
let calls, closes, answer;

before(async () => {
  ({ CreateWorkerDialog, EditWorkerDialog, WorkerHarness } = await loadComponent("tests/support/applications-tools-workers-harness.jsx", {
    "@/lib/api/workers": "tests/support/workers-api-stub.js",
    "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
    sonner: "tests/support/sonner-stub.js",
  }));
});

beforeEach(() => {
  calls = [];
  closes = [];
  answer = () => ({ status: 201, data: {} });
  globalThis.__toasts = [];
  globalThis.__plainRefreshes = 0;
  globalThis.__workersApi = {
    createWorker: async (...args) => {
      calls.push({ name: "createWorker", args });
      return answer(args[1]);
    },
    updateWorker: async (...args) => {
      calls.push({ name: "updateWorker", args });
      return answer(args[2]);
    },
  };
});
afterEach(cleanup);

const PRESETS = [
  { key: "queue", kind: "queue", title: "Laravel queue", command: "php artisan queue:work" },
  { key: "horizon", kind: "horizon", title: "Laravel Horizon", command: "php artisan horizon" },
  { key: "custom", kind: "custom", title: "Custom", command: "" },
];
const EXISTING = {
  id: 9,
  name: "jobs",
  command: "php artisan queue:work --tries=3",
  kind: "queue",
  processes: 2,
  directory: "",
  stop_wait_seconds: 30,
  user: null,
  effective_user: "siteuser",
  log_file: "",
  log_level: "",
  extra_config: "",
  auto_start: true,
  auto_restart: true,
  restart_on_deploy: false,
  enabled: true,
};

function wrap(child) {
  return createElement(WorkerHarness, { messages }, child);
}

function mountCreate(props = {}) {
  const base = { open: true, onOpenChange: (next) => closes.push(next), appId: 4, presets: PRESETS, workers: [], siteUser: "siteuser" };
  return render(wrap(createElement(CreateWorkerDialog, { ...base, ...props })));
}

function mountEdit(props = {}) {
  const base = { open: true, onOpenChange: (next) => closes.push(next), appId: 4, presets: PRESETS, worker: EXISTING, workers: [EXISTING] };
  return render(wrap(createElement(EditWorkerDialog, { ...base, ...props })));
}

const field = (name) => document.querySelector(`[role=dialog] [name="${name}"]`);
const type = (name, value) => fireEvent.change(field(name), { target: { value } });
const submit = (label) => fireEvent.click(screen.getByRole("button", { name: label }));

test("create: opens empty with the add title, one process and the add button", () => {
  mountCreate();
  assert.ok(screen.getByRole("dialog", { name: w.create.title }));
  assert.equal(field("name").value, "");
  assert.equal(field("command").value, "");
  assert.equal(field("processes").value, "1");
  assert.ok(screen.getByRole("button", { name: w.create.submit }));
});

test("a custom-only site offers no type picker or unrelated command template", () => {
  mountCreate({ presets: [PRESETS[2]] });
  assert.equal(screen.queryByRole("combobox"), null);
  assert.equal(screen.queryByRole("button", { name: w.form.useTemplate }), null);
  assert.equal(field("command").placeholder, w.form.commandPlaceholder);
});

test("the worker's effective account is visible but read-only in advanced settings", () => {
  mountEdit();
  fireEvent.click(screen.getByRole("button", { name: w.form.advanced }));
  assert.equal(screen.getByDisplayValue(EXISTING.effective_user).readOnly, true);
});

test("create: an empty form is refused before any request", async () => {
  mountCreate();
  submit(w.create.submit);
  await waitFor(() => assert.ok(document.querySelectorAll("[role=dialog] [data-slot=form-message]").length >= 2));
  assert.equal(calls.length, 0);
});

test("create: a valid form sends trimmed values, never a user, and closes with a toast", async () => {
  mountCreate();
  type("name", "  mailer  ");
  type("command", "  php artisan queue:work  ");
  submit(w.create.submit);
  await waitFor(() => assert.equal(calls.length, 1));
  const [appId, payload] = calls[0].args;
  assert.equal(calls[0].name, "createWorker");
  assert.equal(appId, 4);
  assert.equal(payload.name, "mailer");
  assert.equal(payload.command, "php artisan queue:work");
  assert.equal(payload.user, undefined);
  assert.equal(payload.directory, undefined);
  assert.equal(payload.processes, 1);
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: w.toast.created }]);
});

test("create: a 202 (supervisor being installed) keeps the dialog open and says so", async () => {
  answer = () => ({ status: 202, data: { message: "Installing supervisor first." } });
  mountCreate();
  type("name", "mailer");
  type("command", "php artisan queue:work");
  submit(w.create.submit);
  await screen.findByText("Installing supervisor first.");
  assert.deepEqual(closes, []);
});

test("create: a template from the seed fills name, command and kind", async () => {
  mountCreate({ seed: "horizon" });
  await waitFor(() => assert.equal(field("command").value, "php artisan horizon"));
  assert.equal(field("name").value, "Laravel Horizon");
});

test("create: picking a template fills an empty name, but never overwrites a typed one", async () => {
  mountCreate();
  const pick = async (title) => {
    const trigger = screen.getByRole("button", { name: w.form.useTemplate });
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(title) }));
  };
  await pick("Laravel queue");
  await waitFor(() => assert.equal(field("command").value, "php artisan queue:work"));
  assert.equal(field("name").value, "Laravel queue");
  type("name", "my-name");
  await pick("Laravel Horizon");
  await waitFor(() => assert.equal(field("command").value, "php artisan horizon"));
  assert.equal(field("name").value, "my-name");
});

test("create: Horizon is refused while a queue worker exists", async () => {
  mountCreate({ workers: [EXISTING] });
  const trigger = screen.getByRole("button", { name: w.form.useTemplate });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: "Enter" });
  const horizon = await screen.findByRole("menuitem", { name: /Laravel Horizon/ });
  assert.equal(horizon.getAttribute("aria-disabled"), "true");
});

test("create: a 500 without field errors shows the API's sentence in the dialog", async () => {
  answer = () => {
    throw { response: { status: 500, data: { message: "Supervisor refused the config." } } };
  };
  mountCreate();
  type("name", "mailer");
  type("command", "php artisan queue:work");
  submit(w.create.submit);
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent, /Supervisor refused the config\./);
  assert.deepEqual(closes, []);
});

test("create: a 422 field error lands under its field", async () => {
  answer = (sent) => {
    throw {
      config: { data: JSON.stringify(sent) },
      response: { status: 422, data: { message: "Invalid.", errors: { command: ["The command is not allowed."] } } },
    };
  };
  mountCreate();
  type("name", "mailer");
  type("command", "php artisan queue:work");
  submit(w.create.submit);
  const message = await screen.findByText("The command is not allowed.");
  assert.ok(message.closest("[data-slot=form-item]")?.querySelector('[name="command"]'), "shown under the Command field");
  assert.deepEqual(closes, []);
});

test("create: a worker that did not start shows the add-specific message", async () => {
  answer = (sent) => {
    throw {
      config: { data: JSON.stringify(sent) },
      response: {
        status: 422,
        data: { message: "exited with code 1", reason: "worker_did_not_start", errors: { command: ["It exited at once."] } },
      },
    };
  };
  mountCreate();
  type("name", "mailer");
  type("command", "php artisan queue:work");
  submit(w.create.submit);
  const fieldError = await screen.findByText("It exited at once.");
  assert.ok(fieldError.closest("[data-slot=form-item]")?.querySelector('[name="command"]'), "shown under the Command field");
  assert.match((await screen.findByRole("alert")).textContent, /exited with code 1/);
  assert.equal(globalThis.__plainRefreshes, 0, "nothing changed in the list, so no re-read");
});

test("create: Cancel closes, and reopening starts empty again", async () => {
  const { rerender } = mountCreate();
  type("name", "half-typed");
  fireEvent.click(screen.getByRole("button", { name: w.cancel }));
  assert.deepEqual(closes, [false]);
  rerender(wrap(createElement(CreateWorkerDialog, { open: false, onOpenChange: () => {}, appId: 4, presets: PRESETS, workers: [] })));
  rerender(wrap(createElement(CreateWorkerDialog, { open: true, onOpenChange: () => {}, appId: 4, presets: PRESETS, workers: [] })));
  await waitFor(() => assert.equal(field("name").value, ""));
});

test("edit: opens with the worker's own values and the edit title", () => {
  mountEdit();
  assert.ok(screen.getByRole("dialog", { name: w.edit.title }));
  assert.equal(field("name").value, "jobs");
  assert.equal(field("command").value, "php artisan queue:work --tries=3");
  assert.equal(field("processes").value, "2");
  assert.ok(screen.getByRole("button", { name: w.edit.submit }));
});

test("edit: saving sends the worker id and closes with the updated toast", async () => {
  mountEdit();
  type("command", " php artisan queue:work --tries=5 ");
  submit(w.edit.submit);
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].name, "updateWorker");
  const [appId, id, payload] = calls[0].args;
  assert.equal(appId, 4);
  assert.equal(id, 9);
  assert.equal(payload.command, "php artisan queue:work --tries=5");
  assert.equal(payload.user, undefined);
  await waitFor(() => assert.deepEqual(closes, [false]));
  assert.deepEqual(globalThis.__toasts, [{ kind: "success", message: w.toast.updated }]);
});

test("edit: picking a template never renames the worker", async () => {
  mountEdit({ worker: { ...EXISTING, kind: "custom" }, workers: [] });
  const trigger = screen.getByRole("button", { name: w.form.useTemplate });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /Laravel Horizon/ }));
  await waitFor(() => assert.equal(field("command").value, "php artisan horizon"));
  assert.equal(field("name").value, "jobs");
});

test("edit: the worker itself never blocks its own kind", async () => {
  mountEdit();
  const trigger = screen.getByRole("button", { name: w.form.useTemplate });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: "Enter" });
  const horizon = await screen.findByRole("menuitem", { name: /Laravel Horizon/ });
  assert.notEqual(horizon.getAttribute("aria-disabled"), "true");
});

test("edit: a 500 shows the edit-specific failure in the dialog", async () => {
  answer = () => {
    throw { response: { status: 500, data: {} } };
  };
  mountEdit();
  submit(w.edit.submit);
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent, new RegExp(w.edit.failed.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.deepEqual(closes, []);
  assert.equal(globalThis.__plainRefreshes, 1, "list re-read after the failed edit");
});

test("edit: a worker that did not start re-reads the list, so it shows the old command again", async () => {
  answer = (sent) => {
    throw {
      config: { data: JSON.stringify(sent) },
      response: {
        status: 422,
        data: { message: "exited with code 1", reason: "worker_did_not_start", errors: { command: ["It exited at once."] } },
      },
    };
  };
  mountEdit();
  type("command", "php artisan nope");
  submit(w.edit.submit);
  assert.match((await screen.findByRole("alert")).textContent, /exited with code 1/);
  assert.ok(await screen.findByText("It exited at once."));
  assert.equal(globalThis.__plainRefreshes, 1);
  assert.deepEqual(closes, [], "stays open so the command can be fixed");
});

test("edit: a plain validation error does not re-read the list", async () => {
  answer = (sent) => {
    throw {
      config: { data: JSON.stringify(sent) },
      response: { status: 422, data: { message: "Invalid.", errors: { command: ["The command is not allowed."] } } },
    };
  };
  mountEdit();
  submit(w.edit.submit);
  assert.ok(await screen.findByText("The command is not allowed."));
  assert.equal(globalThis.__plainRefreshes, 0);
});

test("edit: Cancel throws away typed changes", async () => {
  const { rerender } = mountEdit();
  type("name", "renamed");
  fireEvent.click(screen.getByRole("button", { name: w.cancel }));
  assert.deepEqual(closes, [false]);
  const props = { appId: 4, presets: PRESETS, worker: EXISTING, workers: [EXISTING], onOpenChange: () => {} };
  rerender(wrap(createElement(EditWorkerDialog, { ...props, open: false })));
  rerender(wrap(createElement(EditWorkerDialog, { ...props, open: true })));
  await waitFor(() => assert.equal(field("name").value, "jobs"));
});
