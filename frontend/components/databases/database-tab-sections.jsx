import { cookies } from "next/headers";
import { getAllApplications, getAdminerSite, getApplication, getPhpmyadminSite, getSiteTypes } from "@/lib/applications/get-applications";
import { getActiveRestore, getArchivedDatabaseBackups, getBackupTarget, getBackupTargetOptions, getDatabaseBackups, getDatabaseBackupTarget } from "@/lib/backups/get-backups";
import { DISMISSED_RESTORES_COOKIE, parseDismissedRestores } from "@/lib/backups/dismissed-restores";
import { appBackupCoverage } from "@/lib/databases/app-backup-coverage";
import { getImports } from "@/lib/databases/get-imports";
import { getTables } from "@/lib/databases/get-monitor";
import { toolInstallable } from "@/lib/databases/tool-installable";
import { getStorageDestinations } from "@/lib/storage/get-storage";
import { AdminerButton } from "@/components/databases/adminer-button";
import { DatabaseBackups } from "@/components/databases/database-backups";
import { DatabaseDetailsCard } from "@/components/databases/database-details-card";
import { DatabaseImport } from "@/components/databases/database-import";
import { DatabaseTables } from "@/components/databases/database-tables";
import { DeleteDatabaseCard } from "@/components/databases/delete-database-card";
import { PhpmyadminButton } from "@/components/databases/phpmyadmin-button";
import { Badge } from "@/components/ui/badge";

// Each section reads its own data, so a slow one never holds back the rest of the page.

async function installedTools() {
  const { applications, failed, total } = await getAllApplications();
  if (failed) return { phpmyadmin: null, adminer: null };
  if (total > applications.length) {
    const [phpmyadmin, adminer] = await Promise.all([getPhpmyadminSite(), getAdminerSite()]);
    return { phpmyadmin: phpmyadmin.sites, adminer: adminer.sites };
  }
  const active = (type) => applications.filter((application) => application.site_type === type && application.status === "active");
  return { phpmyadmin: active("phpmyadmin"), adminer: active("adminer") };
}

function ToolButtons({ database, phpmyadmin, adminer }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <PhpmyadminButton database={database} canManage variant="default" size="default" {...phpmyadmin} />
      <AdminerButton database={database} canManage variant={database.driver === "pgsql" ? "default" : "outline"} size="default" {...adminer} />
    </div>
  );
}

export function DatabaseToolsPending({ database }) {
  return <ToolButtons database={database} phpmyadmin={{ pending: true }} adminer={{ pending: true }} />;
}

export async function DatabaseTools({ database }) {
  const { phpmyadmin, adminer } = await installedTools();
  // Whether a tool can be installed only matters when it isn't installed yet.
  const missing = phpmyadmin?.length === 0 || adminer?.length === 0;
  const { siteTypes } = missing ? await getSiteTypes() : { siteTypes: [] };
  return (
    <ToolButtons
      database={database}
      phpmyadmin={{ sites: phpmyadmin, installable: toolInstallable(siteTypes, "phpmyadmin") }}
      adminer={{ sites: adminer, installable: toolInstallable(siteTypes, "adminer") }}
    />
  );
}

export async function DatabaseOwnerCards({ details, canManage }) {
  const { database } = details;
  const linked = database.application_id;
  const [owner, target, backups] = await Promise.all([
    linked ? getApplication(linked) : null,
    linked ? getBackupTarget(linked) : null,
    linked ? null : getDatabaseBackups(database.id, { per_page: 5 }),
  ]);

  return (
    <>
      <DatabaseDetailsCard
        {...details}
        canManage={canManage}
        application={owner?.application ?? null}
        appCoverage={linked ? appBackupCoverage(target) : "unknown"}
        hasStandaloneBackup={Boolean(backups) && (backups.meta.counts?.completed > 0 || backups.backups.some((backup) => backup.status === "verified"))}
      />
      <DeleteDatabaseCard database={database} application={owner?.application ?? null} canManage={canManage} />
    </>
  );
}

export async function DatabaseTablesBadge({ databaseId }) {
  const { tables, failed } = await getTables(databaseId);
  if (failed) return null;
  return (
    <Badge variant="secondary" className="ml-1.5 font-normal tabular-nums">
      {tables.length}
    </Badge>
  );
}

export async function DatabaseTablesSection({ database, unavailable }) {
  const read = await getTables(database.id);
  return <DatabaseTables database={database} tables={read.tables} read={read} unavailable={unavailable} />;
}

export async function DatabaseImportSection({ database, exports: exportRows, canManage, unavailable }) {
  const { imports } = await getImports(database.id);
  return <DatabaseImport database={database} imports={imports} exports={exportRows} canManage={canManage} unavailable={unavailable} />;
}

export async function DatabaseBackupsSection({ database, canManage, canViewBackups, canHandleArchives }) {
  const [read, backups, { destinations }, { options }, target] = await Promise.all([
    getDatabaseBackupTarget(database.id),
    getDatabaseBackups(database.id, { per_page: 5 }),
    getStorageDestinations(),
    getBackupTargetOptions(),
    database.application_id ? getBackupTarget(database.application_id) : null,
  ]);
  const ownBackups = canManage && canViewBackups && !read.backedUpWith && !read.failed;
  const [activeRestore, archived] = ownBackups
    ? await Promise.all([
        getActiveRestore(undefined, {
          database: database.id,
          dismissed: parseDismissedRestores((await cookies()).get(DISMISSED_RESTORES_COOKIE)?.value),
        }),
        getArchivedDatabaseBackups(database.engine).then((result) => result.backups),
      ])
    : [null, []];

  return (
    <DatabaseBackups
      database={database}
      read={read}
      backups={backups}
      destinations={destinations}
      backupOptions={options}
      archived={archived}
      activeRestore={activeRestore}
      canManage={canManage}
      canHandleArchives={canHandleArchives}
      appCoverage={target ? appBackupCoverage(target) : "unknown"}
    />
  );
}
