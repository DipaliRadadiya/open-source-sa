import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getPermissions } from "@/lib/permissions/get-permissions";
import { can } from "@/lib/permissions/can";
import { getDatabase } from "@/lib/databases/get-database";
import { getExports } from "@/lib/databases/get-exports";
import { getDatabaseCounts, getEngines } from "@/lib/databases/get-databases";
import { supportsRemoteUsers } from "@/lib/databases/engine-capabilities";
import {
  getAllApplications,
  getPhpmyadminSite,
  getAdminerSite,
  getSiteTypes,
} from "@/lib/applications/get-applications";
import { getTables } from "@/lib/databases/get-monitor";
import { Badge } from "@/components/ui/badge";
import { DatabaseUsers } from "@/components/databases/database-users";
import { ConnectionDetails } from "@/components/databases/connection-details";
import { DatabaseTabs } from "@/components/databases/database-tabs";
import { DatabaseDetailsCard } from "@/components/databases/database-details-card";
import { PhpmyadminButton } from "@/components/databases/phpmyadmin-button";
import { AdminerButton } from "@/components/databases/adminer-button";
import { toolInstallable } from "@/lib/databases/tool-installable";
import { parseApiDate } from "@/lib/format/api-date";
import { DatabaseTables } from "@/components/databases/database-tables";
import { DatabaseExports } from "@/components/databases/database-exports";
import { DatabaseImport } from "@/components/databases/database-import";
import { getImports } from "@/lib/databases/get-imports";
import { applicationById } from "@/lib/backups/database-availability";
import { DeleteDatabaseCard } from "@/components/databases/delete-database-card";
import { DatabaseBackups } from "@/components/databases/database-backups";
import { getActiveRestore, getArchivedDatabaseBackups, getBackupTarget, getBackupTargetOptions, getDatabaseBackups, getDatabaseBackupTarget } from "@/lib/backups/get-backups";
import { appBackupCoverage } from "@/lib/databases/app-backup-coverage";
import { DISMISSED_RESTORES_COOKIE, parseDismissedRestores } from "@/lib/backups/dismissed-restores";
import { cookies } from "next/headers";
import { getStorageDestinations } from "@/lib/storage/get-storage";
import { PageCrumb } from "@/components/sections/page-crumb";
import { LoadFailed } from "@/components/data-table/load-failed";
import { PermissionDenied } from "@/components/sections/permission-denied";
import Link from "@/components/ui/app-link";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";
import { DetailHeader } from "@/components/ui/detail-header";
import { BackLink } from "@/components/ui/back-link";
import { Database } from "lucide-react";
import { SizeText } from "@/components/ui/size-text";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { database } = await params;
  const { data } = await getDatabase(database);
  return { title: data?.name ?? "" };
}

export default async function DatabasePage({ params, searchParams }) {
  const { database: id } = await params;
  const sp = await searchParams;

  const [
    permissions,
    t,
    live,
    exportList,
    tables,
    phpmyadmin,
    adminer,
    importList,
    appList,
    dbCounts,
    catalogue,
    engines,
    backupRead,
    backupList,
    { destinations },
    { options: backupOptions },
  ] = await Promise.all([
    getPermissions(),
    getTranslations("databases"),
    getDatabase(id),
    getExports(),
    getTables(id),
    getPhpmyadminSite(),
    getAdminerSite(),
    getImports(id),
    getAllApplications(),
    getDatabaseCounts(),
    getSiteTypes().catch(() => ({ siteTypes: [] })),
    getEngines().catch(() => ({ engines: [] })),
    getDatabaseBackupTarget(id),
    getDatabaseBackups(id, { per_page: 5 }),
    getStorageDestinations(),
    getBackupTargetOptions(),
  ]);
  const { data, failed, status, failure, message } = live;

  if (!can(permissions, "database", "view")) return <PermissionDenied title={t("title")} feature="database" />;
  const canManage = can(permissions, "database", "manage");
  const canHandleArchives = can(permissions, "backup", "manage");

  if (status === 404) notFound();
  if (failed || !data)
    return (
      <LoadFailed
        description={t("loadFailed")}
        status={status}
        failure={failure} message={message}
      />
    );

  const appCoverage = data.application_id ? appBackupCoverage(await getBackupTarget(data.application_id)) : "unknown";

  const engineRow = (engines.engines ?? []).find((row) => row.engine === data.engine);
  const engineDown = Boolean(engineRow?.installed) && !engineRow.running;
  const engineName = t(`engines.${data.engine}`);
  const activeRestore =
    canManage && !backupRead.backedUpWith && !backupRead.failed && can(permissions, "backup", "view")
      ? await getActiveRestore(undefined, {
          database: data.id,
          dismissed: parseDismissedRestores((await cookies()).get(DISMISSED_RESTORES_COOKIE)?.value),
        })
      : null;
  const archived =
    canManage && !backupRead.backedUpWith && !backupRead.failed && can(permissions, "backup", "view")
      ? (await getArchivedDatabaseBackups(data.engine)).backups
      : [];

  const ownExports = exportList.exports.filter((row) => row.database_id === data.id);
  const lastExport = exportList.failed
    ? undefined
    : (ownExports
        .filter((row) => row.status === "completed" && row.available !== false)
        .map((row) => ({ row, at: parseApiDate(row.finished_at ?? row.created_at)?.getTime() ?? 0 }))
        .sort((a, b) => b.at - a.at)[0]?.row ?? null);

  return (
    <div className="space-y-6">
      <PageCrumb mono>{data.name}</PageCrumb>

      <div className="space-y-3">
        <BackLink href="/databases">{t("backToList")}</BackLink>
        <DetailHeader
          icon={<Database aria-hidden />}
          title={data.name}
          mono
          badges={<Badge variant="muted">{engineName}</Badge>}
          facts={[
            engineDown ? null : <span className="font-mono"><SizeText value={data.size_human} fallback={null} /></span>,
            data.created_at_human ? t("detail.createdWhen", { when: data.created_at_human }) : null,
          ]}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <PhpmyadminButton
                database={data}
                canManage={canManage}
                sites={phpmyadmin.known ? phpmyadmin.sites : null}
                variant="default"
                size="default"
                installable={toolInstallable(catalogue.siteTypes, "phpmyadmin")}
              />
              <AdminerButton
                database={data}
                canManage={canManage}
                sites={adminer.known ? adminer.sites : null}
                variant={data.driver === "pgsql" ? "default" : "outline"}
                size="default"
                installable={toolInstallable(catalogue.siteTypes, "adminer")}
              />
            </div>
          }
        />
      </div>

      <div className="space-y-4">
        {engineDown ? (
          <Caution
            action={
              <Button asChild variant="outline" size="sm">
                <Link href="/services">{t("status.checkServices")}</Link>
              </Button>
            }
          >
            {t("detail.engineDown", { engine: engineName })}
          </Caution>
        ) : null}

        <DatabaseTabs
          initial={sp?.tab}
          mongo={data.engine === "mongodb"}
          overview={
            <div className="space-y-4">
              <ConnectionDetails database={data} canManage={canManage} />
              <DatabaseDetailsCard
                database={data}
                engineName={engineName}
                engineVersion={engineRow?.version?.match(/^\d+(?:\.\d+)*/)?.[0] ?? engineRow?.version ?? null}
                engineDown={engineDown}
                lastExport={lastExport === undefined ? undefined : (lastExport?.finished_at_human ?? lastExport?.created_at_human ?? null)}
                canManage={canManage}
                applications={appList.applications}
                databaseCounts={dbCounts.counts}
                databasesKnown={dbCounts.known}
                siteTypes={catalogue.siteTypes}
                hasStandaloneBackup={backupList.meta.counts?.completed > 0 || backupList.backups.some((backup) => backup.status === "verified")}
                appCoverage={appCoverage}
              />
              <DeleteDatabaseCard
                database={data}
                application={applicationById(appList.applications, data.application_id)}
                canManage={canManage}
              />
            </div>
          }
          counts={{
            users: data.users?.length ?? 0,
            tables: tables.failed || engineDown ? null : tables.tables.length,
            exports: null,
          }}
          users={
            <DatabaseUsers
              database={data}
              canManage={canManage}
              // PostgreSQL roles have no host field for remote access rules.
              remoteUsers={supportsRemoteUsers(engines, data.engine)}
            />
          }
          tables={
            <DatabaseTables
              database={data}
              tables={tables.tables}
              read={tables}
              unavailable={engineDown ? engineName : null}
            />
          }
          exports={
            <div className="space-y-4">
              <DatabaseExports
                database={data}
                exports={exportList.exports}
                read={exportList}
                canManage={canManage}
              />
              <DatabaseImport
                database={data}
                imports={importList.imports}
                exports={exportList.exports}
                canManage={canManage}
                unavailable={engineDown ? engineName : null}
              />
            </div>
          }
          backups={
            <DatabaseBackups
              database={data}
              read={backupRead}
              backups={backupList}
              destinations={destinations}
              backupOptions={backupOptions}
              archived={archived}
              activeRestore={activeRestore}
              canManage={canManage}
              canHandleArchives={canHandleArchives}
              appCoverage={appCoverage}
            />
          }
        />
      </div>
    </div>
  );
}
