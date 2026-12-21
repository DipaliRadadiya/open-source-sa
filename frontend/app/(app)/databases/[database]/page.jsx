import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Database } from "lucide-react";
import { getPermissions } from "@/lib/permissions/get-permissions";
import { can } from "@/lib/permissions/can";
import { getDatabase } from "@/lib/databases/get-database";
import { getEngines } from "@/lib/databases/get-databases";
import { getExports } from "@/lib/databases/get-exports";
import { supportsRemoteUsers } from "@/lib/databases/engine-capabilities";
import { parseApiDate } from "@/lib/format/api-date";
import { ConnectionDetails } from "@/components/databases/connection-details";
import { DatabaseDetailsCard } from "@/components/databases/database-details-card";
import { DatabaseExports } from "@/components/databases/database-exports";
import {
  DatabaseBackupsSection,
  DatabaseImportSection,
  DatabaseOwnerCards,
  DatabaseTablesBadge,
  DatabaseTablesSection,
  DatabaseTools,
  DatabaseToolsPending,
} from "@/components/databases/database-tab-sections";
import { DatabaseTabs, TabLoading } from "@/components/databases/database-tabs";
import { DatabaseUsers } from "@/components/databases/database-users";
import { DeleteDatabaseCard } from "@/components/databases/delete-database-card";
import { PageCrumb } from "@/components/sections/page-crumb";
import { PermissionDenied } from "@/components/sections/permission-denied";
import { LoadFailed } from "@/components/data-table/load-failed";
import Link from "@/components/ui/app-link";
import { BackLink } from "@/components/ui/back-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";
import { DetailHeader } from "@/components/ui/detail-header";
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

  const [permissions, t, live, exportList, engines] = await Promise.all([
    getPermissions(),
    getTranslations("databases"),
    getDatabase(id),
    getExports(),
    getEngines(),
  ]);
  const { data, failed, status, failure, message } = live;

  if (!can(permissions, "database", "view")) return <PermissionDenied title={t("title")} feature="database" />;
  const canManage = can(permissions, "database", "manage");

  if (status === 404) notFound();
  if (failed || !data)
    return (
      <LoadFailed
        description={t("loadFailed")}
        status={status}
        failure={failure} message={message}
      />
    );

  const engineRow = (engines.engines ?? []).find((row) => row.engine === data.engine);
  const engineDown = Boolean(engineRow?.installed) && !engineRow.running;
  const engineName = t(`engines.${data.engine}`);
  const ownExports = exportList.exports.filter((row) => row.database_id === data.id);
  const lastExport = exportList.failed
    ? undefined
    : (ownExports
        .filter((row) => row.status === "completed" && row.available !== false)
        .map((row) => ({ row, at: parseApiDate(row.finished_at ?? row.created_at)?.getTime() ?? 0 }))
        .sort((a, b) => b.at - a.at)[0]?.row ?? null);

  const tab = typeof sp?.tab === "string" ? sp.tab : null;
  const details = {
    database: data,
    engineName,
    engineVersion: engineRow?.version?.match(/^\d+(?:\.\d+)*/)?.[0] ?? engineRow?.version ?? null,
    engineDown,
    lastExport: lastExport === undefined ? undefined : (lastExport?.finished_at_human ?? lastExport?.created_at_human ?? null),
  };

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
            canManage ? (
              <Suspense fallback={<DatabaseToolsPending database={data} />}>
                <DatabaseTools database={data} />
              </Suspense>
            ) : null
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
              <Suspense
                fallback={
                  <>
                    <DatabaseDetailsCard {...details} canManage={canManage} pending />
                    <DeleteDatabaseCard database={data} canManage={canManage} pending />
                  </>
                }
              >
                <DatabaseOwnerCards details={details} canManage={canManage} />
              </Suspense>
            </div>
          }
          counts={{
            users: data.users?.length ?? 0,
            exports: null,
          }}
          tablesBadge={
            engineDown ? null : (
              <Suspense fallback={null}>
                <DatabaseTablesBadge databaseId={data.id} />
              </Suspense>
            )
          }
          users={
            <DatabaseUsers
              database={data}
              canManage={canManage}
              // PostgreSQL roles have no host field for remote access rules.
              remoteUsers={supportsRemoteUsers(engines, data.engine)}
            />
          }
          tables={
            <Suspense fallback={<TabLoading />}>
              <DatabaseTablesSection database={data} unavailable={engineDown ? engineName : null} />
            </Suspense>
          }
          exports={tab !== "exports" ? null :
            <div className="space-y-4">
              <DatabaseExports
                database={data}
                exports={exportList.exports}
                read={exportList}
                canManage={canManage}
              />
              <Suspense fallback={<TabLoading />}>
                <DatabaseImportSection
                  database={data}
                  exports={exportList.exports}
                  canManage={canManage}
                  unavailable={engineDown ? engineName : null}
                />
              </Suspense>
            </div>
          }
          backups={tab !== "backups" ? null :
            <Suspense fallback={<TabLoading />}>
              <DatabaseBackupsSection
                database={data}
                canManage={canManage}
                canViewBackups={can(permissions, "backup", "view")}
                canHandleArchives={can(permissions, "backup", "manage")}
              />
            </Suspense>
          }
        />
      </div>
    </div>
  );
}
