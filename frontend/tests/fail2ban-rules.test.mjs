import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { locales } from "../i18n/routing.js";
import {
  applicationFail2banResponseSchema,
  fail2banConfigFormSchema,
  missingPlaceholders,
} from "../lib/schemas/application-fail2ban.js";
import { botRuleError, effectiveBlockedBots, hasBot, isAllowedBot } from "../lib/schemas/bot-rule.js";
import { hasShellComment } from "../lib/schemas/cronjob.js";
import { randomPassword } from "../lib/databases/random.js";
import { redisSettingsSchema } from "../lib/schemas/settings.js";

const messages = Object.fromEntries(locales.map((locale) => [
  locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")),
]));

const JAIL = "[{name}]\nenabled = true\nlogpath = {logpath}\nfilter = {filter}\n";
const FILTER = "[{name}]\nfailregex = ^<HOST> .*\nignoreregex =\n";

test("a site that has never been set up parses to a null config, not an empty one", () => {
  const parsed = applicationFail2banResponseSchema.parse({
    fail2ban: null,
    jail_template: JAIL,
    filter_template: FILTER,
  });

  // Null means never configured; blank files still count as a configuration.
  assert.equal(parsed.fail2ban, null);
  assert.equal(parsed.jail_template, JAIL);
});

test("a configured site keeps both halves of its config", () => {
  const parsed = applicationFail2banResponseSchema.parse({
    fail2ban: { jail_name: "sVoss-blog", jail_content: JAIL, filter_content: FILTER },
    jail_template: JAIL,
    filter_template: FILTER,
  });

  assert.equal(parsed.fail2ban.jail_name, "sVoss-blog");
  assert.equal(parsed.fail2ban.filter_content, FILTER);
});

test("a response missing the templates does not take the page down", () => {
  const parsed = applicationFail2banResponseSchema.parse({ fail2ban: null });
  assert.equal(parsed.jail_template, "");
  assert.equal(parsed.filter_template, "");
});

test("both files are required — the backend refuses a half-configured jail", () => {
  assert.equal(
    fail2banConfigFormSchema.safeParse({
      jail_config_content: JAIL,
      filter_config_content: FILTER,
    }).success,
    true,
  );

  for (const half of [
    { jail_config_content: JAIL, filter_config_content: "" },
    { jail_config_content: "   ", filter_config_content: FILTER },
  ]) {
    assert.equal(fail2banConfigFormSchema.safeParse(half).success, false);
  }
});

test("content is capped at what the column accepts", () => {
  const tooLong = "a".repeat(65536);
  assert.equal(
    fail2banConfigFormSchema.safeParse({
      jail_config_content: tooLong,
      filter_config_content: FILTER,
    }).success,
    false,
  );
});

test("a placeholder the user deleted is reported, one that was never there is not", () => {
  assert.deepEqual(missingPlaceholders(JAIL, "[{name}]\nlogpath = /var/log/x\n"), [
    "{filter}",
    "{logpath}",
  ]);
  assert.deepEqual(missingPlaceholders(JAIL, JAIL), []);
});

test("an edit that keeps every placeholder reports nothing", () => {
  assert.deepEqual(
    missingPlaceholders(JAIL, JAIL.replace("enabled = true", "enabled = false")),
    [],
  );
});

test("accepts the shapes real crawler tokens take", () => {
  for (const value of ["GPTBot", "Google-Extended", "anthropic-ai", "GPTBot/1.3", "SemrushBot-OCOB"]) {
    assert.equal(botRuleError(value), null, value);
  }
});

test("refuses anything that could not be a user-agent token", () => {
  for (const value of ["has space", 'quote"', "brace{}", "back\\slash", "new\nline", "x"]) {
    assert.equal(botRuleError(value), "invalid", JSON.stringify(value));
  }
});

test("refuses catch-alls, because they match ordinary crawlers", () => {
  for (const value of ["bot", "BOTS", "crawler", "spider", "agent", "mozilla"]) {
    assert.equal(botRuleError(value), "tooBroad", value);
  }
});

test("the charset check runs first, as it does on the backend", () => {
  // These values fail both checks, so the order determines the error message.
  for (const value of ["*", ".*", ".", "a"]) {
    assert.equal(botRuleError(value), "invalid", value);
  }
});

test("refuses search engines but allows their training opt-out tokens", () => {
  assert.equal(botRuleError("googlebot"), "searchEngine");
  assert.equal(botRuleError("Applebot"), "searchEngine");
  assert.equal(botRuleError("Applebot-Extended"), null);
  assert.equal(botRuleError("Google-Extended"), null);
});

test("an empty field is not an error, just nothing to add", () => {
  assert.equal(botRuleError(""), null);
  assert.equal(botRuleError("   "), null);
  assert.equal(botRuleError(undefined), null);
});

test("membership is case-insensitive, like the vhost match", () => {
  assert.equal(hasBot(["GPTBot"], "gptbot"), true);
  assert.equal(hasBot(["GPTBot"], " GPTBOT "), true);
  assert.equal(hasBot(["GPTBot"], "ClaudeBot"), false);
});

test("effective list is policy + additions", () => {
  assert.deepEqual(
    effectiveBlockedBots(["GPTBot", "CCBot"], ["EvilBot"], []),
    ["GPTBot", "CCBot", "EvilBot"],
  );
});

test("an allow beats the policy AND a contradictory block", () => {
  assert.deepEqual(effectiveBlockedBots(["GPTBot", "CCBot"], [], ["GPTBot"]), ["CCBot"]);
  assert.deepEqual(effectiveBlockedBots(["CCBot"], ["GPTBot"], ["gptbot"]), ["CCBot"]);
});

test("the same bot is never counted twice", () => {
  assert.deepEqual(effectiveBlockedBots(["GPTBot"], ["gptbot"], []), ["GPTBot"]);
});

test("no policy and no rules blocks nothing", () => {
  assert.deepEqual(effectiveBlockedBots([], [], []), []);
});

test("legacy_v7 allows exempt every bot containing the name", () => {
  assert.equal(isAllowedBot(["GPT"], "GPTBot"), false);
  assert.equal(isAllowedBot(["GPT"], "GPTBot", { contains: true }), true);
  assert.deepEqual(effectiveBlockedBots(["GPTBot", "ClaudeBot"], [], ["gpt"], { contains: true }), ["ClaudeBot"]);
  assert.deepEqual(effectiveBlockedBots(["GPTBot", "ClaudeBot"], [], ["gpt"]), ["GPTBot", "ClaudeBot"]);
});

test("bot traffic distinguishes configured actions from requests actually blocked", () => {
  for (const l of locales) {
    const tr = messages[l].applications.botBlocker.traffic;
    assert.ok(tr.columns.status, l);
    assert.notEqual(tr.columns.status, "Right now", l);
    assert.match(tr.summary, /\{blocked, plural/, l);
  }
  const en = messages.en.applications.botBlocker.traffic;
  assert.equal(en.columns.status, "Your settings");
  assert.equal(en.blocked, "Block");
  assert.match(en.summary, /\{blocked, plural, other \{# blocked\}\}/);
  assert.match(en.blockedHits, /\{count, plural/);
});

test("a cron command with a # note is caught; # inside quotes, URLs and $# is not", () => {
  for (const c of ["echo hello # nightly note", "# only a note", "echo hi;# x", "a && #b", "x|#y"]) assert.equal(hasShellComment(c), true, c);
  for (const c of ['echo "#tag"', "echo '# x'", "curl https://x.y/#frag", "echo $#", "echo a\\ #b", "php artisan schedule:run"]) assert.equal(hasShellComment(c), false, c);
});

test("generated database passwords never contain =", () => {
  for (let i = 0; i < 2000; i += 1) assert.doesNotMatch(randomPassword(), /=/);
});

test("Redis settings accept unsafe policies from the server and default to an empty list", () => {
  const base = { maxmemory: "268435456", maxmemory_policy: "allkeys-lru", has_password: true };
  assert.deepEqual(redisSettingsSchema.parse({ ...base, unsafe_policies: ["allkeys-lru"] }).unsafe_policies, ["allkeys-lru"]);
  assert.deepEqual(redisSettingsSchema.parse(base).unsafe_policies, []);
});

test("every language warns about an unsafe Redis policy", () => {
  for (const locale of locales) {
    assert.ok(messages[locale].settings.performance.redis.unsafePolicy, locale);
  }
});

test("login rules and application summaries preserve their placeholders in every language", () => {
  for (const locale of locales) {
    const m = messages[locale];
    const f = m.applications.fail2ban;
    for (const key of ["pathLabel", "pathHint", "answerLabel", "answerHintError", "answerHintPage"]) assert.ok(f.loginRule[key], `${locale} ${key}`);
    assert.ok(f.loginRule.answers.error && f.loginRule.answers.page && f.loginRule.errors.required && f.loginRule.errors.invalid, locale);
    assert.ok(f.rules.title && f.rules.description && f.rules.errors.maxretry && f.rules.errors.findtime && f.files.toggle, locale);
    for (const key of ["setupBody", "onNoRule", "onWordPress", "onCustom"]) assert.ok(f.state[key], `${locale} ${key}`);
    assert.match(f.state.onPath, /\{path\}/, locale);
    assert.match(m.sync.summary.previewAddable, /=0 \{/, locale);
    assert.match(m.docker.registries.confirm.title, /\{name\}/, locale);
    assert.match(m.applications.php.budget.equation, /\{workers\}/, locale);
    if (locale !== "en") assert.doesNotMatch(m.applications.php.budget.equation, /\bworkers\b(?! *\})/i, locale);
  }
});

test("configuration errors can be expanded and collapsed in every language", () => {
  for (const locale of locales) {
    const f = messages[locale].applications.fail2ban;
    assert.ok(f.outputShowAll && f.outputErrorsOnly, locale);
  }
});

test("every language explains SSH and repeat offenders", () => {
  for (const locale of locales) {
    const { about } = messages[locale].fail2ban.jails;
    assert.ok(about?.sshd && about?.recidive, locale);
  }
});

test("unban failures identify the affected address in every language", () => {
  for (const locale of locales) {
    const { banned } = messages[locale].fail2ban;
    assert.match(banned.unbanFailed, /\{ip\}/, locale);
    assert.ok(banned.unbanAllFailed, locale);
  }
});

test("all eight locales have specific save labels, list guidance and the own-IP placeholder", () => {
  for (const locale of locales) {
    const { settings } = messages[locale].fail2ban;
    for (const key of ["saveRules", "ignoreHint", "ignoreDraftHint", "inputLabel", "ignoreAdded", "ignoreRemoved"]) {
      assert.ok(settings[key], `${locale}: ${key}`);
    }
    for (const key of ["ignoreAdded", "ignoreRemoved", "removeYouDescription"]) {
      assert.match(settings[key], /\{ip\}/, `${locale}: ${key}`);
    }
    assert.match(settings.yourIpMissing, /\{ip\}/, locale);
    assert.doesNotMatch(settings.ignoreHint, /can never lock you out/i);
    if (locale === "en") continue;
    for (const key of ["saveRules", "ignoreDraftHint", "inputLabel", "ignoreAdded", "ignoreRemoved"]) {
      assert.notEqual(settings[key], messages.en.fail2ban.settings[key], `${locale}: translated ${key}`);
    }
  }
});

test("jail statuses, the rule preview and the entry count are translated in all eight locales", () => {
  for (const locale of locales) {
    const f = messages[locale].fail2ban;
    for (const key of ["badgeOff", "badgeEnabled", "badgeFailing", "badgeBanned"]) assert.ok(f.jails[key], `${locale}: ${key}`);
    for (const key of ["badgeFailing", "badgeBanned"]) assert.match(f.jails[key], /\{count\}/, `${locale}: ${key}`);
    for (const key of ["previewTitle", "previewInvalid", "previewHint", "entriesCount"]) assert.ok(f.settings[key], `${locale}: ${key}`);
    assert.match(f.settings.entriesCount, /\{count, plural,/);
    assert.doesNotMatch(f.settings.summary, /Right now:/);
    if (locale === "en") {
      assert.doesNotMatch(f.jails.stateQuiet, /watching/i);
      assert.doesNotMatch(f.jails.stateUnknown, /watching/i);
      assert.match(f.settings.summary, /With these values/);
    }
  }
});

test("address examples and the current IP stay intact in every language", () => {
  for (const locale of locales) {
    const f = messages[locale].fail2ban;
    assert.equal(f.lockout.ipPlaceholder, "203.0.113.10", locale);
    assert.match(f.settings.ipPlaceholder, /203\.0\.113\.5.*203\.0\.113\.0\/24/, locale);
    assert.match(f.settings.yourIpMissing, /\{ip\}/, locale);
    assert.equal((f.settings.yourIpMissing.match(/\{ip\}/g) ?? []).length, 1, locale);
    assert.ok(f.settings.yourIpMissing.length < 110, `${locale}: concise notice`);
  }
});
