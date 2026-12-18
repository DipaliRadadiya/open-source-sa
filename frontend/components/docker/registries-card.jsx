"use client";

import { HeadIcon } from "@/components/ui/head-icon";
import { ROW_ICON, ROW_TEXT } from "@/components/data-table/row-actions";
import { DataTable } from "@/components/ui/data-table";
import { RefreshButton } from "@/components/data-table/refresh-button";
import { CardFactCells } from "@/components/data-table/card-list";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRefresh } from "@/hooks/use-refresh";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircle2, ChevronRight, Clock, ExternalLink, KeyRound, Loader2, MoreHorizontal, Pencil, PlugZap, Plus, Server, Trash2, XCircle } from "lucide-react";
import {
  createRegistry,
  deleteRegistry,
  testRegistry,
  updateRegistry,
} from "@/lib/api/docker";
import { registryFormSchema } from "@/lib/schemas/docker";
import {
  REGISTRY_PROVIDERS,
  registryProvider,
  providerForAddress,
  issuesTemporaryTokens,
} from "@/lib/docker/registry-providers";
import { apiMessage } from "@/lib/api/error-message";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Caution } from "@/components/ui/caution";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormModal } from "@/components/ui/form-modal";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { DENIED, DisabledReasonProvider, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProviderLogo } from "@/components/integrations/git/provider-logo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

export function RegistriesCard({ initialRegistries, canManage }) {
  const t = useTranslations("docker.registries");
  const { refreshAndWait } = useRefresh();

  const [testing, setTesting] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [dialog, setDialog] = useState(null);

  async function test(registry) {
    setTesting(registry.id);
    try {
      const { data } = await testRegistry(registry.id);
      await refreshAndWait();
      if (data?.success) toast.success(t("testPassed", { name: registry.name }));
      else toast.error(t(`errors.${data?.registry?.last_test_error ?? "unknown"}`));
    } catch (error) {
      toast.error(apiMessage(error, t("failed")));
    } finally {
      setTesting(null);
    }
  }

  async function remove(target) {
    setDeleting(target.id);
    try {
      await deleteRegistry(target.id);
      await refreshAndWait();
      toast.success(t("removed", { name: target.name }));
      setConfirm(null);
    } catch (error) {
      toast.error(apiMessage(error, t("failed")));
    } finally {
      setDeleting(null);
    }
  }

  const addButton = (
    <ReasonTooltip reason={canManage ? null : DENIED}>
      <Button disabled={!canManage} onClick={() => setDialog({ registry: null })} data-registry-add>
        <Plus className="size-4" />
        {t("add")}
      </Button>
    </ReasonTooltip>
  );

  const rowProps = (registry) => ({
    registry,
    canManage,
    testing: testing === registry.id,
    onTest: () => test(registry),
    onEdit: () => setDialog({ registry }),
    onDelete: () => setConfirm(registry),
  });
  const columns = [
    { id: "registry", header: t("columns.registry"), meta: { className: "w-[45%]" }, cell: registryCell("identity") },
    { id: "status", header: t("columns.status"), meta: { className: "w-[35%] whitespace-normal" }, cell: registryCell("status") },
    { id: "usedBy", header: t("columns.usedBy"), cell: registryCell("usedBy") },
    { id: "actions", header: () => <span className="sr-only">{t("moreActions", { name: "" })}</span>, meta: { className: "w-px text-right" }, cell: registryCell("actions") },
  ];

  return (
    <>
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
            <HeadIcon icon={KeyRound} />
            <div className="min-w-0">
              <h2 className="flex min-h-9 items-center text-[15px] font-semibold tracking-tight">{t("listTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("hint")}</p>
            </div>
          </div>
          {initialRegistries.length > 0 ? (
            <div className="ms-auto flex shrink-0 items-center gap-2">
              <RefreshButton />
              {addButton}
            </div>
          ) : null}
        </div>

        <CardContent className="px-5 py-0">
          {initialRegistries.length === 0 ? (
            <div className="mx-auto flex max-w-lg flex-col items-center gap-5 py-10 text-center sm:py-12">
              <span className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/15">
                <KeyRound className="size-6" aria-hidden />
              </span>
              <div className="space-y-2">
                <p className="text-[15px] font-semibold tracking-tight">{t("emptyTitle")}</p>
                <p className="max-w-md text-sm leading-6 text-muted-foreground">{t("emptyBody")}</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {REGISTRY_PROVIDERS.map((provider) => (
                  <span
                    key={provider.id}
                    className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground"
                  >
                    <RegistryLogo provider={provider.id} className="size-3.5" />
                    {t(`providers.${provider.id}.label`)}
                  </span>
                ))}
              </div>
              {addButton}
            </div>
          ) : (
            <>
              {/* As Central's registries (Krishna, 17 Dec): cards below the table width, a table
                  with Registry, Status and Used by above it. */}
              <div className="space-y-3 py-4 lg:hidden">
                {initialRegistries.map((registry) => (
                  <RegistryCard key={registry.id} {...rowProps(registry)} />
                ))}
              </div>
              <div className="-mx-5 hidden border-t lg:block [&_table]:min-w-[54rem]">
                <DataTable bare roomy columns={columns} data={initialRegistries} rowId={(registry) => String(registry.id)} meta={{ rowProps }} />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {dialog ? (
        <RegistryDialog
          key={dialog.registry?.id ?? "new"}
          registry={dialog.registry}
          onOpenChange={(next) => !next && setDialog(null)}
          onTest={test}
        />
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && deleting === null && setConfirm(null)}
        icon={Trash2}
        tone="destructive"
        title={t("confirm.title", { name: confirm?.name ?? "" })}
        // Deleting doesn't touch the apps; a credential that couldn't be revoked while in use couldn't be revoked at all.
        description={
          confirm?.applications_count
            ? t("confirm.bodyInUse", { count: confirm.applications_count })
            : t("confirm.body")
        }
        confirmLabel={t("remove")}
        confirmVariant="destructive"
        pending={deleting !== null}
        onConfirm={() => confirm && remove(confirm)}
      />
    </>
  );
}

function RegistryLogo({ provider, className = "size-4" }) {
  if (provider === "dockerhub") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src="/site-types/docker.svg" alt="" aria-hidden className={`shrink-0 ${className}`} />;
  }
  if (provider === "ghcr") return <ProviderLogo provider="github" className={className} />;
  if (provider === "gitlab") return <ProviderLogo provider="gitlab" className={className} />;
  return <Server className={`shrink-0 text-muted-foreground ${className}`} aria-hidden />;
}

function RegistryStatus({ registry }) {
  const t = useTranslations("docker.registries");
  const tone =
    registry.status === "connected"
      ? "text-success"
      : registry.status === "failed"
        ? "text-destructive"
        : "text-muted-foreground";
  const Icon = registry.status === "connected" ? CheckCircle2 : registry.status === "failed" ? XCircle : Clock;
  // One wrapping sentence beside its icon, so a long failure reason never splits word by word.
  return (
    <p className={`flex items-start gap-1.5 text-start text-xs whitespace-normal ${tone}`}>
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        {registry.status_title}
        {registry.status === "failed" && registry.last_test_error ? ` · ${t(`errors.${registry.last_test_error}`)}` : null}
      </span>
    </p>
  );
}

function useRegistryParts({ registry, canManage, testing, onTest, onEdit, onDelete }) {
  const t = useTranslations("docker.registries");
  const provider = providerForAddress(registry.registry);

  const identity = (
    <div className="flex min-w-0 gap-3 whitespace-normal">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
        <RegistryLogo provider={provider} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-h-8 items-center">
          <span className="min-w-0 text-sm font-medium break-all">{registry.name}</span>
        </div>
        <p className="-mt-1 min-w-0 text-xs break-words text-muted-foreground">
          {t(`providers.${provider}.label`)} · <span className="font-mono">{registry.registry}</span> ·{" "}
          <span className="font-mono">{registry.username}</span>
        </p>
      </div>
    </div>
  );
  const usedBy = (
    <span className="text-sm text-muted-foreground">
      {registry.applications_count ? t("usedBySites", { count: registry.applications_count }) : t("usedByNone")}
    </span>
  );
  const test = (
    <Button variant="ghost" className={ROW_TEXT} disabled={!canManage || testing} aria-busy={testing} onClick={onTest}>
      {testing ? <Loader2 className="size-3.5 animate-spin" /> : <PlugZap className="size-3.5" />}
      {t("test")}
    </Button>
  );
  const menu = canManage ? (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className={ROW_ICON} aria-label={t("moreActions", { name: registry.name })}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("moreActions", { name: registry.name })}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil className="size-4" />
          {t("edit")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-4" />
          {t("remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
  const actions = (
    <div className="flex shrink-0 items-center justify-end gap-2">
      {test}
      {menu}
    </div>
  );
  return { identity, status: <RegistryStatus registry={registry} />, usedBy, actions, test, menu };
}

function RegistryCard(props) {
  const t = useTranslations("docker.registries");
  const { identity, status, usedBy, actions } = useRegistryParts(props);
  // As the backup cards: Test and ⋯ on the right of the name (under it, on the right, when there is
  // no room), then the facts running to the card's bottom edge.
  return (
    <DisabledReasonProvider denied={!props.canManage}>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">{identity}</div>
          <div className="ms-auto -me-2">{actions}</div>
        </div>
        <CardFactCells
          items={[
            { key: "status", label: t("columns.status"), children: status },
            { key: "usedBy", label: t("columns.usedBy"), children: usedBy },
          ]}
        />
      </div>
    </DisabledReasonProvider>
  );
}

function RegistryCell({ part, ...props }) {
  const parts = useRegistryParts(props);
  return <DisabledReasonProvider denied={!props.canManage}>{parts[part]}</DisabledReasonProvider>;
}

// Stable cell renderers; the row's props come through the table's meta.
const CELLS = {};
function registryCell(part) {
  CELLS[part] ??= function RegistryTableCell({ row, table }) {
    return <RegistryCell part={part} {...table.options.meta.rowProps(row.original)} />;
  };
  return CELLS[part];
}

function fieldError(error, invalid) {
  if (!error) return null;
  return error.type === "too_small" ? "requiredField" : invalid;
}

function focusAddButton(event) {
  const opener = document.querySelector("[data-registry-add]");
  if (!opener) return;
  event.preventDefault();
  opener.focus();
}

function RegistryDialog({ registry, onOpenChange, onTest }) {
  const t = useTranslations("docker.registries");
  const tc = useTranslations("common");
  const { refreshAndWait } = useRefresh();
  const creating = registry === null;
  const [provider, setProvider] = useState(creating ? null : providerForAddress(registry.registry));

  if (!provider) {
    return (
      <FormModal
        open
        onOpenChange={onOpenChange}
        onCloseAutoFocus={focusAddButton}
        icon={KeyRound}
        title={t("add")}
        description={t("fields.provider")}
      >
        <div className="space-y-2">
          {REGISTRY_PROVIDERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setProvider(option.id)}
              className="flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                <RegistryLogo provider={option.id} className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t(`providers.${option.id}.label`)}</span>
                <span className="block text-xs text-muted-foreground">
                  {option.address ? <span className="font-mono">{option.address}</span> : t("providers.other.hint")}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      </FormModal>
    );
  }

  return (
    <RegistryForm
      registry={registry}
      provider={provider}
      onBack={creating ? () => setProvider(null) : null}
      onOpenChange={onOpenChange}
      onSaved={async (name, saved, credentialChanged) => {
        await refreshAndWait();
        toast.success(creating ? t("created", { name }) : t("updated", { name }));
        onOpenChange(false);
        if (saved?.id && credentialChanged) onTest?.(saved);
      }}
      tc={tc}
    />
  );
}

function RegistryForm({ registry, provider, onBack, onOpenChange, onSaved, tc }) {
  const t = useTranslations("docker.registries");
  const creating = registry === null;
  const preset = registryProvider(provider);
  const [failure, setFailure] = useState(null);

  const schema = creating
    ? registryFormSchema
    : registryFormSchema.extend({ token: z.literal("").or(registryFormSchema.shape.token) });

  const form = useForm({
    resolver: zodResolver(schema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      name: registry?.name ?? (provider === "other" ? "" : t(`providers.${provider}.label`)),
      registry: registry?.registry ?? preset.address,
      username: registry?.username ?? "",
      // Always empty, never a mask.
      token: "",
    },
  });
  const address = useWatch({ control: form.control, name: "registry" });
  const submitting = form.formState.isSubmitting;

  async function onSubmit(values) {
    setFailure(null);
    const payload = { ...values };
    if (!payload.token) delete payload.token;
    try {
      const { data } = creating ? await createRegistry(payload) : await updateRegistry(registry.id, payload);
      const credentialChanged =
        creating ||
        Boolean(payload.token) ||
        payload.registry !== registry.registry ||
        payload.username !== registry.username;
      await onSaved(payload.name, data?.registry, credentialChanged);
    } catch (error) {
      if (error.response?.data?.errors) {
        handleValidationError(error, form);
        return;
      }
      setFailure(apiMessage(error, t("failed")));
    }
  }

  return (
    <Form {...form}>
      <FormModal
        open
        onOpenChange={(next) => !submitting && onOpenChange(next)}
        onCloseAutoFocus={creating ? focusAddButton : undefined}
        asForm
        onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}
        icon={KeyRound}
        title={creating ? t("add") : t("editTitle", { name: registry.name })}
        description={t("formDescription")}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
              {creating ? t("add") : t("save")}
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/[0.06] p-3 shadow-e1">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-card shadow-e1">
            <RegistryLogo provider={provider} className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{t(`providers.${provider}.label`)}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {preset.addressFixed ? preset.address : t("providers.other.hint")}
            </p>
          </div>
          {onBack ? (
            <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={submitting}>
              {t("change")}
            </Button>
          ) : null}
        </div>

        {failure ? (
          <Caution tone="destructive" size="md">
            <p className="leading-relaxed">{failure}</p>
          </Caution>
        ) : null}

        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel required hint={t("nameHint")}>{t("fields.name")}</FormLabel>
              <FormControl>
                <Input placeholder={t("placeholders.name")} autoComplete="off" {...field} />
              </FormControl>
              <FormMessage field={t("fields.name")}>{fieldError(form.formState.errors.name, t("invalid.name"))}</FormMessage>
            </FormItem>
          )}
        />

        {preset.addressFixed ? null : (
          <FormField
            control={form.control}
            name="registry"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("fields.registry")}</FormLabel>
                <FormControl>
                  <Input placeholder={t("placeholders.registry")} autoComplete="off" spellCheck={false} className="font-mono text-sm" {...field} />
                </FormControl>
                <FormDescription>{t("registryHint")}</FormDescription>
                <FormMessage field={t("fields.registry")}>{fieldError(form.formState.errors.registry, t("invalid.registry"))}</FormMessage>
                {issuesTemporaryTokens(address) ? <Caution size="md">{t("temporaryToken")}</Caution> : null}
              </FormItem>
            )}
          />
        )}

        <FormField
          control={form.control}
          name="username"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("fields.username")}</FormLabel>
              <FormControl>
                <Input placeholder={preset.usernamePlaceholder} autoComplete="off" spellCheck={false} {...field} />
              </FormControl>
              <FormDescription>{t(`providers.${provider}.usernameHint`)}</FormDescription>
              <FormMessage field={t("fields.username")}>{fieldError(form.formState.errors.username, t("invalid.username"))}</FormMessage>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="token"
          render={({ field }) => (
            <FormItem>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <FormLabel required={creating}>{t("fields.token")}</FormLabel>
                {preset.docsUrl ? (
                  <a
                    href={preset.docsUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="relative after:absolute after:-inset-x-1 after:-inset-y-1.5 inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {t(`providers.${provider}.linkLabel`)}
                    <ExternalLink className="size-3" aria-hidden />
                  </a>
                ) : null}
              </div>
              <FormControl>
                <PasswordInput
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={preset.tokenPlaceholder}
                  className="font-mono text-sm"
                  {...field}
                  onChange={(event) => field.onChange(event.target.value.trim())}
                />
              </FormControl>
              <FormDescription>
                {creating ? t(`providers.${provider}.tokenHint`) : t("tokenHintEdit")}
              </FormDescription>
              <FormMessage field={t("fields.token")}>{fieldError(form.formState.errors.token, t("invalid.token"))}</FormMessage>
            </FormItem>
          )}
        />
      </FormModal>
    </Form>
  );
}
