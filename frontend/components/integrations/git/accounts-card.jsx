"use client";

import { HeadIcon } from "@/components/ui/head-icon";
import { useCallback, useEffect, useState } from "react";
import { usePendingKeys } from "@/hooks/use-pending-keys";
import Link from "@/components/ui/app-link";
import { useRefresh } from "@/hooks/use-refresh";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ArrowRight, GitBranch, Plus, RefreshCw } from "lucide-react";
import { getAccountStatuses, testAccount } from "@/lib/api/git";
import { gitStatusesResponseSchema } from "@/lib/schemas/git";
import { apiMessage } from "@/lib/api/error-message";
import { Button } from "@/components/ui/button";
import { useBranding } from "@/components/branding-provider";
import { Card, CardContent } from "@/components/ui/card";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { AccountCard, AccountCell, checkRepositoryAccess } from "@/components/integrations/git/account-row";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/data-table/empty-state";
import { ProviderLogo } from "@/components/integrations/git/provider-logo";
import { ConnectDialog } from "@/components/integrations/git/connect-dialog";
import { EditDialog } from "@/components/integrations/git/edit-dialog";
import { ReplaceTokenDialog } from "@/components/integrations/git/replace-token-dialog";
import { DisconnectDialog } from "@/components/integrations/git/disconnect-dialog";

// Check provider status in the browser so a slow provider can't delay the page.
export function AccountsCard({ accounts = [], providers = [], canManage, providersFailed }) {
  const t = useTranslations("git");
  const { name: brand } = useBranding();
  const { refreshAndWait } = useRefresh();
  const [statuses, setStatuses] = useState(null);
  const [rechecking, setRechecking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectProvider, setConnectProvider] = useState(null);
  const [justConnected, setJustConnected] = useState(null);
  const [editing, setEditing] = useState(null);
  const [replacing, setReplacing] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const testing = usePendingKeys();

  const load = useCallback(async (signal) => {
    try {
      const { data } = await getAccountStatuses({ signal });
      const parsed = gitStatusesResponseSchema.safeParse(data);
      if (parsed.success) setStatuses(parsed.data.statuses);
    } catch {
      // A failed status check doesn't mean the account is disconnected.
    }
  }, []);

  async function recheck() {
    setRechecking(true);
    await load();
    setRechecking(false);
  }

  useEffect(() => {
    if (accounts.length === 0) return undefined;

    const controller = new AbortController();
    (async () => {
      await load(controller.signal);
    })();
    return () => controller.abort();
  }, [accounts.length, load]);

  async function check(account) {
    if (testing.isPending(account.id)) return;
    testing.start(account.id);
    try {
      await testAccount(account.id);
      await refreshAndWait();
      toast.success(t("actions.checked", { label: account.label }));
      await load();
    } catch (error) {
      toast.error(apiMessage(error, t("actions.checkFailed")));
    } finally {
      testing.finish(account.id);
    }
  }

  const statusFor = (id) => statuses?.find((row) => row.id === id);

  const [repos, setRepos] = useState({});
  async function testRepositories(account) {
    setRepos((current) => ({ ...current, [account.id]: { checking: true, result: null } }));
    const result = await checkRepositoryAccess(account.id);
    setRepos((current) => ({ ...current, [account.id]: { checking: false, result } }));
  }

  const rowProps = (account) => ({
    account,
    status: statusFor(account.id),
    loading: statuses === null,
    canManage,
    testing: testing.isPending(account.id),
    repo: repos[account.id],
    onTestRepos: () => testRepositories(account),
    onTest: () => check(account),
    onEdit: () => setEditing(account),
    onReplace: () => setReplacing(account),
    onDisconnect: () => setDisconnecting(account),
  });

  const columns = [
    { id: "account", header: t("accounts.account"), meta: { className: "w-[44%]" }, cell: cellFor("account") },
    { id: "status", header: t("accounts.status"), cell: cellFor("status") },
    { id: "checked", header: t("accounts.lastChecked"), cell: cellFor("checked") },
    { id: "actions", header: () => <span className="sr-only">{t("actions.menu")}</span>, meta: { className: "w-px text-right" }, cell: cellFor("actions") },
  ];

  const connectReason = !canManage
    ? DENIED
    : providersFailed || providers.length === 0
      ? t("connect.unavailable")
      : null;

  const connectButton = (
    <ReasonTooltip reason={connectReason}>
      <Button
        disabled={Boolean(connectReason)}
        onClick={() => {
          setConnectProvider(null);
          setConnecting(true);
        }}
        data-git-connect
      >
        <Plus className="size-4" />
        {t("connect.action")}
      </Button>
    </ReasonTooltip>
  );

  return (
    <>
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex items-center gap-3">
            <HeadIcon icon={GitBranch} />
            <h2 className="text-[15px] font-semibold tracking-tight">
              {t("accounts.title")}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {accounts.length > 0 ? (
              <IconTooltip label={t("accounts.recheck")}>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-9"
                  disabled={rechecking}
                  aria-label={t("accounts.recheck")}
                  onClick={recheck}
                >
                  <RefreshCw className={`size-4 ${rechecking ? "animate-spin" : ""}`} />
                </Button>
              </IconTooltip>
            ) : null}
            {accounts.length > 0 ? connectButton : null}
          </div>
        </div>

        <CardContent className="px-5 py-0">
          {accounts.length === 0 && !canManage ? (
            <EmptyState icon={GitBranch} title={t("empty.title")} description={t("noPermission")} />
          ) : accounts.length === 0 ? (
            <div className="grid gap-6 py-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-center md:gap-10">
              <div className="flex flex-col items-center gap-4 text-center md:items-start md:text-left">
                <span className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/15">
                  <GitBranch className="size-6" aria-hidden />
                </span>
                <div className="space-y-2">
                  <p className="text-[15px] font-semibold tracking-tight">{t("empty.title")}</p>
                  <p className="text-sm leading-6 text-muted-foreground">{t("empty.description")}</p>
                  <p className="text-xs leading-5 text-muted-foreground">{t("connect.readOnly", { brand })}</p>
                </div>
                {connectButton}
              </div>

              <div className="rounded-xl border bg-muted/30 p-4 sm:p-5">
                <p className="text-sm font-medium">{t("empty.stepsTitle")}</p>
                <ol className="mt-3 space-y-3 text-sm text-muted-foreground">
                  {[t("empty.step1"), t("empty.step2"), t("empty.step3")].map((step, index) => (
                    <li key={step} className="flex items-start gap-3">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-background text-xs font-medium text-foreground ring-1 ring-border">
                        {index + 1}
                      </span>
                      <div className="min-w-0 space-y-2">
                        <span className="block leading-5">{step}</span>
                        {index === 0 && providers.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {providers.map((provider) => (
                              <ReasonTooltip key={provider.name} reason={connectReason}>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  disabled={Boolean(connectReason)}
                                  aria-label={t("empty.connectNamed", { name: provider.title })}
                                  onClick={() => {
                                    setConnectProvider(provider);
                                    setConnecting(true);
                                  }}
                                >
                                  <ProviderLogo provider={provider.name} className="size-3.5" />
                                  {provider.title}
                                </Button>
                              </ReasonTooltip>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ) : (
            <>
              {justConnected ? (
                <div className="border-b py-4">
                  <div className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card ring-1 ring-foreground/10">
                        <ProviderLogo provider={justConnected.provider} className="size-4" />
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="flex min-h-8 items-center text-sm font-medium">
                          {t("onboarding.title", { label: justConnected.label })}
                        </p>
                        <p className="text-xs leading-5 text-muted-foreground">
                          {t("onboarding.description")}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" asChild className="shrink-0">
                      <Link
                        href={
                          justConnected.id
                            ? `/applications/create?type=git&git_account=${justConnected.id}`
                            : "/applications/create?type=git"
                        }
                      >
                        {t("onboarding.action")}
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </Button>
                  </div>
                </div>
              ) : null}
              <div className="space-y-3 py-4 lg:hidden">
                {accounts.map((account) => (
                  <AccountCard key={account.id} {...rowProps(account)} />
                ))}
              </div>
              {/* The minimum width lets the table scroll rather than squeeze the actions. */}
              <div className="-mx-(--card-spacing) hidden border-t lg:block [&_table]:min-w-[54rem]">
                <DataTable bare roomy columns={columns} data={accounts} rowId={(account) => String(account.id)} meta={{ rowProps }} />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {canManage ? (
        <>
          <ConnectDialog
            key={connectProvider?.name ?? "picker"}
            initialProvider={connectProvider}
            providers={providers}
            open={connecting}
            onAccountConnected={setJustConnected}
            onOpenChange={setConnecting}
          />
          {editing ? (
            <EditDialog
              key={`edit-${editing.id}`}
              account={editing}
              open
              onOpenChange={(next) => !next && setEditing(null)}
            />
          ) : null}
          {replacing ? (
            <ReplaceTokenDialog
              key={`replace-${replacing.id}`}
              account={replacing}
              open
              onOpenChange={(next) => !next && setReplacing(null)}
            />
          ) : null}
          {disconnecting ? (
            <DisconnectDialog
              account={disconnecting}
              open
              onOpenChange={(next) => !next && setDisconnecting(null)}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

// Cache cell components so a status update doesn't remount the rows.
const CELLS = {};
function cellFor(part) {
  CELLS[part] ??= function AccountTableCell({ row, table }) {
    return <AccountCell part={part} {...table.options.meta.rowProps(row.original)} />;
  };
  return CELLS[part];
}
