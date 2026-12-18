import { useTranslations } from "next-intl";
import { DisabledReasonProvider } from "@/components/ui/reason-tooltip";
import { cn } from "@/lib/utils";
import { ROW_ICON, ROW_TEXT } from "@/components/data-table/row-actions";
import {
  CheckCircle2,
  CircleHelp,
  FolderGit2,
  KeyRound,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { getRepositories } from "@/lib/api/git";
import { repositoriesResponseSchema } from "@/lib/schemas/git";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProviderLogo } from "@/components/integrations/git/provider-logo";
import { AccountHealth, LastChecked } from "@/components/integrations/git/account-health";
import { CardFactCells } from "@/components/data-table/card-list";

// The pieces of one account, shared by its phone card and its table row. The repository check's
// state lives in the list (`repo`: { checking, result }), so the row's cells see the same check.
function useAccountParts({
  account,
  canManage,
  onTest,
  onEdit,
  onReplace,
  onDisconnect,
  testing,
  status,
  repo = {},
  onTestRepos,
}) {
  const t = useTranslations("git");
  const broken = status?.status === "invalid";
  const testingRepos = Boolean(repo.checking);
  const repositoryAccess = repo.result ?? null;
  const testRepositories = onTestRepos;

  const identity = (
    <>
      {/* The provider's own logo, as on Central. */}
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
        <ProviderLogo provider={account.provider} className="size-5" />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        {/* The name centred on the logo; who it signs in as and where on their own line under it, so
            a wrap on a phone never pulls the name off the logo's centre. */}
        <div className="flex min-h-8 flex-wrap content-center items-center gap-x-2 gap-y-1">
          <span className="min-w-0 text-sm font-medium break-all">{account.label}</span>
          <Badge variant="secondary" className="font-normal">
            {account.provider_title}
          </Badge>
        </div>
        {account.identifier || account.host ? (
          <div className="-mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {account.identifier ? <span className="truncate font-mono text-xs text-muted-foreground">{account.identifier}</span> : null}
            {account.host ? <span className="truncate font-mono text-xs text-muted-foreground">{account.host}</span> : null}
            <AccountDetails account={account} />
          </div>
        ) : (
          <AccountDetails account={account} />
        )}
      </div>
    </>
  );

  const repoResult =
    repositoryAccess === "available" ? (
      <p role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-xs text-success">
        <CheckCircle2 className="size-3.5" />
        {t("repositoryAccess.available")}
      </p>
    ) : repositoryAccess === "empty" ? (
      <div role="status" aria-live="polite" className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
        <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{t("repositoryAccess.empty")}</p>
          <p className="leading-5 text-muted-foreground">{t("repositoryAccess.emptyHint")}</p>
        </div>
      </div>
    ) : repositoryAccess === "failed" ? (
      <p role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-xs text-destructive">
        <TriangleAlert className="size-3.5" />
        {t("repositoryAccess.failed")}
      </p>
    ) : testingRepos ? (
      <p role="status" aria-live="polite" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <RefreshCw className="size-3.5 animate-spin" />
        {t("repositoryAccess.checking")}
      </p>
    ) : null;

  // As on Central (Krishna, 17 Dec): Check connection on the row, Check repository access in the ⋯
  // menu with Edit, Replace token and Disconnect.
  const actions = (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button variant="ghost" className={ROW_TEXT} disabled={!canManage || testing} aria-busy={testing} onClick={onTest}>
        <RefreshCw className={`size-3.5 ${testing ? "animate-spin" : ""}`} />
        {testing ? t("actions.checking") : t("actions.check")}
      </Button>
      {broken && canManage ? (
        <Button variant="ghost" className={ROW_TEXT} onClick={onReplace}>
          <KeyRound className="size-3.5" />
          {t("actions.replace")}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={cn(ROW_ICON, "shrink-0")} disabled={!canManage}>
            <MoreHorizontal className="size-4" />
            <span className="sr-only">{t("actions.menu")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-52">
          <DropdownMenuItem onClick={testRepositories} disabled={testingRepos}>
            <FolderGit2 className="size-4" />
            {t("repositoryAccess.action")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil className="size-4" />
            {t("actions.edit")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onReplace}>
            <KeyRound className="size-4" />
            {t("actions.replace")}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDisconnect}>
            <Trash2 className="size-4" />
            {t("actions.disconnect")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return { identity, repoResult, actions };
}

// Checks whether the token can list repositories: "available", "empty" or "failed".
export async function checkRepositoryAccess(accountId) {
  try {
    const { data } = await getRepositories(accountId, { page: 1 });
    const result = repositoriesResponseSchema.safeParse(data);
    if (!result.success) return "failed";
    return result.data.repositories.length > 0 ? "available" : "empty";
  } catch {
    return "failed";
  }
}

// One cell of the table (`part`: account, status, checked or actions).
export function AccountCell({ part, ...props }) {
  const { identity, repoResult, actions } = useAccountParts(props);
  const content =
    part === "account" ? (
      <div className="grid gap-2 whitespace-normal">
        <div className="flex min-w-0 gap-3">{identity}</div>
        {repoResult ? <div className="ps-11">{repoResult}</div> : null}
      </div>
    ) : part === "status" ? (
      <div className="whitespace-normal">
        <AccountHealth status={props.status} loading={props.loading} />
      </div>
    ) : part === "checked" ? (
      <LastChecked status={props.status} loading={props.loading} />
    ) : (
      <div className="flex justify-end [&>div]:flex-nowrap">{actions}</div>
    );
  return <DisabledReasonProvider denied={!props.canManage}>{content}</DisabledReasonProvider>;
}

// Below the table width, a card as on Central (Krishna, 17 Dec): the account and its buttons in the
// head, Status in a framed fact cell, any repository check result above it.
export function AccountCard(props) {
  const t = useTranslations("git");
  const { identity, repoResult, actions } = useAccountParts(props);
  return (
    <DisabledReasonProvider denied={!props.canManage}>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 gap-3">{identity}</div>
          <div className="ms-auto">{actions}</div>
        </div>
        {repoResult}
        <CardFactCells
          items={[
            { key: "status", label: t("accounts.status"), children: <AccountHealth status={props.status} loading={props.loading} /> },
            { key: "checked", label: t("accounts.lastChecked"), children: <LastChecked status={props.status} loading={props.loading} /> },
          ]}
        />
      </div>
    </DisabledReasonProvider>
  );
}

function AccountDetails({ account }) {
  const t = useTranslations("git.details");
  const scopes = account.scopes ?? [];

  return (
    <InfoHint label={t("label")}>
      <div className="space-y-2 text-xs">
        <Fact label={t("scopes")}>
          {account.provider === "github" && scopes.length === 0 ? (
            <span className="text-background/70">
              {t("noScopesFineGrained")}
            </span>
          ) : scopes.length ? (
            <span className="flex flex-wrap gap-1">
              {scopes.map((scope) => (
                <code key={scope} className="rounded bg-background/15 px-1.5 py-0.5 font-mono text-background">
                  {scope}
                </code>
              ))}
            </span>
          ) : (
            <span className="text-background/70">{t("noScopes")}</span>
          )}
        </Fact>
        {account.workspace ? (
          <Fact label={t("workspace")}>
            <span className="font-mono">{account.workspace}</span>
          </Fact>
        ) : null}
        <Fact label={t("lastVerified")}>
          {account.last_verified_at_human ?? t("never")}
        </Fact>
        <Fact label={t("connected")}>{account.created_at_human ?? "—"}</Fact>
      </div>
    </InfoHint>
  );
}

function Fact({ label, children }) {
  return (
    <div className="space-y-0.5">
      <p className="text-background/60">{label}</p>
      <div>{children}</div>
    </div>
  );
}
