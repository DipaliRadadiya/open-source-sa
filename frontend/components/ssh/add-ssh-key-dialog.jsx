import { useState } from "react";
import Link from "@/components/ui/app-link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import {
  CheckCircle2,
  Download,
  Equal,
  KeyRound,
  Loader2,
  Plus,
  Sparkles,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { deploySshKey, generateSshKey } from "@/lib/api/ssh-keys";
import {
  addSshKeyFormSchema,
  deployResponseSchema,
  generateResponseSchema,
  privateKeyFileName,
} from "@/lib/schemas/ssh-key";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { useRefresh } from "@/hooks/use-refresh";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Caution } from "@/components/ui/caution";
import { ChoiceField } from "@/components/ui/choice-field";
import { CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormModal } from "@/components/ui/form-modal";
import { PasswordInput } from "@/components/ui/password-input";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { TruncatedText } from "@/components/ui/truncated-text";
import { InfoHint } from "@/components/ui/info-hint";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";

function startValues(sshKey, users, defaultUserIds = []) {
  const owners = new Set((sshKey?.users ?? []).map((u) => u.id));
  const candidates = users.filter((u) => !owners.has(u.id)).map((u) => u.id);
  return {
    mode: "paste",
    name: sshKey?.names?.[0] ?? "",
    public_key: sshKey?.publicKey ?? "",
    type: "ed25519",
    passphrase: "",
    // A key is a way in, so users are ticked on purpose; only a single choice is pre-ticked.
    system_user_ids: defaultUserIds.length
      ? defaultUserIds.filter((id) => candidates.includes(id))
      : candidates.length === 1
        ? candidates
        : [],
  };
}

// Add a key (sshKey null) or add an existing one to more users. Mounted fresh on each open, so a
// generated private key lives only in this component's state and is gone once it closes.
export function AddSshKeyDialog({ open, sshKey, users, defaultUserIds = [], canOpenFirewall, login, onOpenChange }) {
  const t = useTranslations("ssh");
  const { refresh } = useRefresh();
  const [outcome, setOutcome] = useState(null);
  const [saved, setSaved] = useState(false);
  const [askClose, setAskClose] = useState(false);

  const form = useForm({
    resolver: zodResolver(addSshKeyFormSchema),
    defaultValues: startValues(sshKey, users, defaultUserIds),
  });

  const mode = useWatch({ control: form.control, name: "mode" });
  const picked = useWatch({ control: form.control, name: "system_user_ids" }) ?? [];
  const busy = form.formState.isSubmitting;
  const owners = new Set((sshKey?.users ?? []).map((u) => u.id));
  const available = users.filter((u) => !owners.has(u.id));
  const holdsPrivateKey = Boolean(outcome?.privateKey);

  function close() {
    setOutcome(null);
    setSaved(false);
    setAskClose(false);
    onOpenChange(false);
  }

  function handleOpenChange(next) {
    if (next || busy) return;
    if (holdsPrivateKey && !saved) {
      setAskClose(true);
      return;
    }
    close();
  }

  async function onSubmit(values) {
    const system_user_ids = values.system_user_ids;
    try {
      if (values.mode === "generate") {
        const { data } = await generateSshKey({
          name: values.name,
          system_user_ids,
          type: values.type,
          passphrase: values.passphrase,
        });
        const parsed = generateResponseSchema.parse(data);
        refresh();
        setOutcome({
          generated: true,
          privateKey: parsed.private_key ?? null,
          publicKey: parsed.public_key ?? null,
          type: parsed.type ?? values.type,
          results: parsed.results,
          warnings: parsed.warnings,
          usernames: users.filter((u) => system_user_ids.includes(u.id)).map((u) => u.username),
          // Made only to use elsewhere: on nobody here, so the list won't show it.
          standalone: system_user_ids.length === 0,
        });
        return;
      }

      const { data } = await deploySshKey({ name: values.name, public_key: values.public_key.trim(), system_user_ids });
      const parsed = deployResponseSchema.parse(data);
      const added = parsed.results.filter((r) => r.status === "added").length;
      if (added) toast.success(t("toast.added", { count: added }));
      refresh();
      const clean =
        parsed.results.length > 0 &&
        parsed.warnings.length === 0 &&
        parsed.results.every((r) => r.status === "added" && r.warnings.length === 0);
      if (clean) {
        close();
        return;
      }
      setOutcome({ generated: false, results: parsed.results, warnings: parsed.warnings });
    } catch (error) {
      const status = error?.response?.status;
      const body = error?.response?.data;
      // Generate answers 500 with per-user results when the key went on nobody.
      if (status === 500 && Array.isArray(body?.results)) {
        const parsed = generateResponseSchema.safeParse(body);
        setOutcome({
          generated: true,
          privateKey: null,
          failedMessage: body?.message ?? t("generateFailed"),
          results: parsed.success ? parsed.data.results : [],
          warnings: parsed.success ? parsed.data.warnings : [],
        });
        refresh();
        return;
      }
      handleValidationError(error, form, {
        fallback: values.mode === "generate" ? t("generateFailed") : t("addFailed"),
      });
    }
  }

  const anyAdded = outcome?.results.some((r) => r.status === "added");
  const title = holdsPrivateKey
    ? t("saveTitle")
    : outcome
      ? anyAdded
        ? t("addedTitle")
        : t("notAddedTitle")
      : sshKey
        ? t("addToTitle", { name: sshKey.name })
        : t("addTitle");
  const description = holdsPrivateKey
    ? outcome.standalone
      ? t("saveDescriptionStandalone")
      : t("saveDescription")
    : outcome
      ? null
      : sshKey
        ? t("addToDescription")
        : t("addDescription");

  return (
    <>
      <Form {...form}>
        <FormModal
          open={open}
          onOpenChange={handleOpenChange}
          asForm={!outcome}
          onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}
          icon={KeyRound}
          title={title}
          description={description}
          footer={
            outcome ? (
              <Button type="button" variant={holdsPrivateKey && !saved ? "outline" : "default"} onClick={() => handleOpenChange(false)}>
                {t("done")}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>
                  {t("cancel")}
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : mode === "generate" ? <Sparkles className="size-4" /> : <Plus className="size-4" />}
                  {mode === "generate" ? t("generateSubmit") : t("addSubmit", { count: picked.length })}
                </Button>
              </>
            )
          }
        >
          {outcome ? (
            <Outcome outcome={outcome} canOpenFirewall={canOpenFirewall} login={login} saved={saved} onSaved={() => setSaved(true)} />
          ) : (
            <>
              {sshKey ? null : (
                <FormField
                  control={form.control}
                  name="mode"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <ChoiceField
                          variant="card"
                          className="grid gap-2 sm:grid-cols-2"
                          aria-label={t("modeLabel")}
                          value={field.value}
                          onChange={(value) => {
                            field.onChange(value);
                            form.clearErrors();
                          }}
                          disabled={busy}
                          options={[
                            { value: "paste", label: t("mode.paste"), hint: t("mode.pasteHint") },
                            { value: "generate", label: t("mode.generate"), hint: t("mode.generateHint") },
                          ]}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>{t("name")}</FormLabel>
                    <FormControl>
                      <Input placeholder={t("namePlaceholder")} autoComplete="off" maxLength={255} disabled={busy} {...field} />
                    </FormControl>
                    <FormMessage field={t("name")} />
                  </FormItem>
                )}
              />

              {mode === "paste" ? (
                sshKey?.publicKey ? (
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium">{t("publicKey")}</p>
                    <TruncatedText as="p" className="rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs text-muted-foreground">
                      {sshKey.publicKey}
                    </TruncatedText>
                  </div>
                ) : (
                  <FormField
                    control={form.control}
                    name="public_key"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel required>{t("publicKey")}</FormLabel>
                        <FormControl>
                          <Textarea
                            rows={3}
                            spellCheck={false}
                            placeholder="ssh-ed25519 AAAA…"
                            className="font-mono text-xs"
                            disabled={busy}
                            {...field}
                          />
                        </FormControl>
                        <p className="text-xs text-muted-foreground">{sshKey ? t("publicKeyAgain") : t("publicKeyHint")}</p>
                        <FormMessage field={t("publicKey")} />
                      </FormItem>
                    )}
                  />
                )
              ) : (
                <>
                  <FormField
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("type")}</FormLabel>
                        <FormControl>
                          <ChoiceField
                            variant="card"
                            className="grid gap-2 sm:grid-cols-2"
                            aria-label={t("type")}
                            value={field.value}
                            onChange={field.onChange}
                            disabled={busy}
                            options={[
                              { value: "ed25519", label: <TypeLabel name="Ed25519" info={t("typeInfo.ed25519")} />, hint: t("typeEd25519") },
                              { value: "rsa", label: <TypeLabel name="RSA 4096" info={t("typeInfo.rsa")} />, hint: t("typeRsa") },
                            ]}
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="passphrase"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("passphrase")}</FormLabel>
                        <FormControl>
                          <PasswordInput autoComplete="new-password" maxLength={1024} disabled={busy} {...field} />
                        </FormControl>
                        <p className="text-xs text-muted-foreground">{t("passphraseHint")}</p>
                        <FormMessage field={t("passphrase")} />
                      </FormItem>
                    )}
                  />
                </>
              )}

              <FormField
                control={form.control}
                name="system_user_ids"
                render={({ field }) => {
                  const all = available.length > 0 && available.every((u) => field.value.includes(u.id));
                  const set = (next) => {
                    field.onChange(next);
                    if (next.length) form.clearErrors("system_user_ids");
                  };
                  return (
                    <FormItem>
                      <fieldset className="space-y-2" disabled={busy}>
                        <legend className="mb-1 text-sm font-medium">
                          {t("users")}
                          {mode === "generate" ? <span className="font-normal text-muted-foreground"> · {t("usersOptional")}</span> : null}
                        </legend>
                        <label className="flex items-center gap-2 text-sm font-medium">
                          <ReasonTooltip reason={available.length === 0 ? t("actions.everyoneHasIt") : null}>
                            <Checkbox
                              checked={all}
                              disabled={available.length === 0}
                              onCheckedChange={(on) => set(on === true ? available.map((u) => u.id) : [])}
                            />
                          </ReasonTooltip>
                          {t("allUsers", { count: available.length })}
                        </label>
                        <div className="grid max-h-48 gap-1.5 overflow-y-auto rounded-md border p-2.5">
                          {users.map((user) => {
                            const has = owners.has(user.id);
                            return (
                              <label key={user.id} className={has ? "flex items-center gap-2 text-sm text-muted-foreground" : "flex items-center gap-2 text-sm"}>
                                <ReasonTooltip reason={has ? t("status.existing", { user: user.username }) : null}>
                                  <Checkbox
                                    checked={has || field.value.includes(user.id)}
                                    disabled={has}
                                    onCheckedChange={(on) =>
                                      set(on === true ? [...new Set([...field.value, user.id])] : field.value.filter((id) => id !== user.id))
                                    }
                                  />
                                </ReasonTooltip>
                                <span className="truncate font-mono">{user.username}</span>
                                {has ? <span className="shrink-0 text-xs">{t("hasIt")}</span> : null}
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            </>
          )}
        </FormModal>
      </Form>

      <ConfirmDialog
        open={askClose}
        onOpenChange={(next) => !next && setAskClose(false)}
        icon={TriangleAlert}
        tone="destructive"
        title={t("closeUnsaved.title")}
        description={t("closeUnsaved.description")}
        cancelLabel={t("closeUnsaved.back")}
        confirmLabel={t("closeUnsaved.confirm")}
        confirmVariant="destructive"
        onConfirm={close}
      />
    </>
  );
}

// What happened first (one line per kind of answer), then, for a generated key, two numbered
// steps: save the private key, then log in. Notes about SSH login or the firewall come last.
function Outcome({ outcome, canOpenFirewall, login, saved, onSaved }) {
  const t = useTranslations("ssh");

  function download() {
    const blob = new Blob([outcome.privateKey.endsWith("\n") ? outcome.privateKey : `${outcome.privateKey}\n`], {
      type: "application/octet-stream",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = privateKeyFileName(outcome.type);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onSaved();
  }

  const file = privateKeyFileName(outcome.type);
  const firstUser = outcome.results.find((r) => r.status !== "failed")?.system_user?.username ?? outcome.usernames?.[0];
  const command =
    login?.host && firstUser
      ? `ssh -i ~/.ssh/${file}${login.port && login.port !== 22 ? ` -p ${login.port}` : ""} ${firstUser}@${login.host}`
      : null;

  return (
    <div className="space-y-4">
      {outcome.failedMessage ? (
        <Caution size="md" tone="destructive">
          <p>{outcome.failedMessage}</p>
        </Caution>
      ) : null}

      <Results results={outcome.results} />

      {outcome.privateKey ? (
        <ol className="space-y-3">
          <Step number={1} title={t("stepSave")}>
            {saved ? (
              <p className="flex items-center gap-1.5 text-sm text-success">
                <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                {t("saved")}
              </p>
            ) : (
              <p className="text-sm font-medium text-destructive">{t("privateOnce")}</p>
            )}
            <pre className="max-h-32 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all select-all">
              {outcome.privateKey}
            </pre>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" onClick={download}>
                <Download className="size-4" />
                {t("download", { file })}
              </Button>
              <CopyButton text value={outcome.privateKey} label={t("copy")} onCopied={onSaved} />
            </div>
          </Step>
          {outcome.standalone && outcome.publicKey ? (
            <Step number={2} title={t("stepPublicKey")}>
              <div className="flex items-center gap-1 rounded-md border bg-muted/40 pr-1 pl-3">
                <TruncatedText as="p" className="min-w-0 flex-1 py-2 font-mono text-xs">
                  {outcome.publicKey}
                </TruncatedText>
                <CopyButton value={outcome.publicKey} label={t("actions.copyPublicKey")} className="size-7" />
              </div>
              <p className="text-xs text-muted-foreground">{t("notOnServer")}</p>
            </Step>
          ) : command ? (
            <Step number={2} title={t("stepLogin")}>
              <div className="flex items-center gap-1 rounded-md border bg-muted/40 pr-1 pl-3">
                <code className="min-w-0 flex-1 truncate py-2 font-mono text-xs">{command}</code>
                <CopyButton value={command} label={t("copyCommand")} className="size-7" />
              </div>
            </Step>
          ) : null}
        </ol>
      ) : null}

      <AccessOffNote results={outcome.results} />
      {outcome.warnings.includes("ssh_port_closed") ? (
        <Caution
          size="md"
          action={
            canOpenFirewall ? (
              <Button asChild variant="outline" size="sm" className="h-8">
                <Link href="/firewall" prefetch={false}>
                  {t("openFirewall")}
                </Link>
              </Button>
            ) : null
          }
        >
          <p>{t("portClosed")}</p>
        </Caution>
      ) : null}
    </div>
  );
}

// A key type's name with its own (i): what the type is and when to pick it.
function TypeLabel({ name, info }) {
  const t = useTranslations("ssh");
  return (
    <span className="inline-flex items-center gap-1">
      {name}
      <InfoHint label={t("typeInfo.about", { type: name })}>{info}</InfoHint>
    </span>
  );
}

function Step({ number, title, children }) {
  return (
    <li className="space-y-2.5 rounded-lg border p-3.5">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs text-primary">
          {number}
        </span>
        {title}
      </p>
      {children}
    </li>
  );
}

// Everyone it went on in one green line; users who already had it, and failures, one line each.
function Results({ results }) {
  const t = useTranslations("ssh");
  const locale = useLocale();
  const name = (row) => row.system_user?.username ?? String(row.system_user?.id ?? "");
  const added = results.filter((row) => row.status === "added").map(name);
  const others = results.filter((row) => row.status !== "added");
  if (results.length === 0) return null;
  return (
    <ul className="space-y-1.5 text-sm" aria-label={t("results")}>
      {added.length ? (
        <li className="flex items-start gap-1.5 font-medium text-success">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("addedTo", { users: new Intl.ListFormat(locale, { type: "conjunction" }).format(added), count: added.length })}
        </li>
      ) : null}
      {others.map((row, index) => {
        const user = name(row);
        const failed = row.status === "failed";
        const Icon = failed ? XCircle : Equal;
        return (
          <li key={`${user}-${index}`} className="space-y-0.5">
            <span className={failed ? "flex items-start gap-1.5 text-destructive" : "flex items-start gap-1.5 text-muted-foreground"}>
              <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              {failed ? t("status.failed", { user }) : t("status.existing", { user })}
            </span>
            {failed && row.reference ? (
              <span className="block ps-5.5 font-mono text-xs text-muted-foreground">{t("reference", { reference: row.reference })}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// Users whose SSH login is off, named once for all of them.
function AccessOffNote({ results }) {
  const t = useTranslations("ssh");
  const locale = useLocale();
  const names = results
    .filter((row) => row.warnings?.includes("ssh_access_off"))
    .map((row) => row.system_user?.username ?? String(row.system_user?.id ?? ""))
    .filter(Boolean);
  if (names.length === 0) return null;
  const users = new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  return (
    <Caution size="md">
      <p>{t("accessOff", { users, count: names.length })}</p>
    </Caution>
  );
}
