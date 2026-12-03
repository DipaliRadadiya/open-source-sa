import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/ui/page-header";
import { getPermissions } from "@/lib/permissions/get-permissions";
import { can } from "@/lib/permissions/can";
import { getApplication } from "@/lib/applications/get-applications";
import { getWebConfig, getWebConfigRevisions } from "@/lib/web-config/get-web-config";
import { LoadFailed } from "@/components/data-table/load-failed";
import { PermissionDenied } from "@/components/sections/permission-denied";
import { isSettled } from "@/lib/applications/settled";
import { WebConfigTabs } from "@/components/applications/web-config/web-config-tabs";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { application } = await params;
  const [t, result] = await Promise.all([getTranslations("applications.webConfig"), getApplication(application)]);
  return { title: `${t("pageTitle")} — ${result.application?.name ?? ""}` };
}

export default async function ApplicationWebConfigPage({ params, searchParams }) {
  const { application: id } = await params;
  const { tab } = await searchParams;
  const [permissions, appPermissions, t, result] = await Promise.all([
    getPermissions(),
    getPermissions("application", id).catch(() => []),
    getTranslations("applications.webConfig"),
    getApplication(id),
  ]);

  if (!can(permissions, "application", "view")) return <PermissionDenied title={t("pageTitle")} />;
  if (result.status === 404) redirect("/applications?gone=1");
  if (result.failed || !result.application) return <LoadFailed description={t("loadFailed")} status={result.status} failure={result.failure} message={result.message} debug={result.debug} />;
  if (!can(appPermissions, "app_web_config", "view", "application")) {
    // Not offered on Docker sites: the backend answers 404 there.
    if ((await getWebConfig(id)).status === 404) return <PermissionDenied title={t("pageTitle")} notForType />;
    return <PermissionDenied title={t("pageTitle")} />;
  }

  const application = result.application;
  const canManage = can(appPermissions, "app_web_config", "manage", "application");
  // Opening the page records an edit made over SSH as a version, so history is read after it.
  const config = isSettled(application) ? await getWebConfig(id) : null;
  const history = config && !config.failed ? await getWebConfigRevisions(id) : null;

  return (
    <div className="space-y-6">
      <PageHeader title={t("pageTitle")} subtitle={t("pageDescription")} />

      {!config ? (
        <div className="rounded-2xl border bg-muted/30 p-6 text-sm text-muted-foreground">{t("notSettled")}</div>
      ) : config.failed ? (
        <LoadFailed description={t(config.status === 409 ? "unreadable" : "loadFailed")} status={config.status} failure={config.failure} message={config.message} debug={config.debug} />
      ) : (
        <WebConfigTabs
          appId={id}
          config={config.config}
          revisions={history.revisions}
          historyFailed={history.failed}
          canManage={canManage}
          initialTab={tab === "history" ? "history" : "editor"}
        />
      )}
    </div>
  );
}
