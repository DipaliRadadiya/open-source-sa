import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { AppWindow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadFailed } from "@/components/data-table/load-failed";
import { BackupsPanel } from "@/components/applications/backups/backups-panel";

export function DatabaseBackups({ database, read, backups, destinations, backupOptions, archived = [], activeRestore = null, canManage, canHandleArchives, appCoverage = "unknown" }) {
  const t = useTranslations("backups.database");

  if (read.failed) {
    return <LoadFailed description={t("loadFailed")} status={read.status} failure={read.failure} message={read.message} debug={read.debug} />;
  }

  if (read.backedUpWith) {
    const owner = read.backedUpWith;
    const notBackedUp = appCoverage === "filesOnly" || appCoverage === "none";
    return (
      <Card className="gap-0 py-0">
        <CardContent className="flex flex-wrap items-start gap-3 px-5 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset from-muted to-muted/40 ring-border text-muted-foreground">
            <AppWindow className="size-5" aria-hidden />
          </span>
          <div className="min-w-60 flex-1 space-y-1">
            <p className="flex min-h-10 items-center font-semibold">
              {t(notBackedUp ? "backedUpWith.notTitle" : "backedUpWith.title", { application: owner.application_name ?? "" })}
            </p>
            <p className="text-sm text-muted-foreground">
              {t(appCoverage === "filesOnly" ? "backedUpWith.filesOnlyBody" : appCoverage === "none" ? "backedUpWith.noneBody" : "backedUpWith.body")}
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href={`/applications/${owner.application_id}/backups`} prefetch={false}>{t("backedUpWith.action")}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <BackupsPanel
      subject="database"
      database={{ id: database.id, name: database.name }}
      target={read.target}
      destinations={destinations}
      backups={backups.backups}
      total={backups.meta.total}
      backupsFailed={backups.failed}
      backupsForbidden={backups.failed && backups.status === 403}
      keptCount={
        backups.failed || backups.meta.total > backups.backups.length
          ? null
          : backups.backups.filter((backup) => backup.status === "verified" && !backup.is_safety).length
      }
      activeRestore={activeRestore}
      canManage={canManage}
      canRestore={canManage}
      canTurnOff={canManage}
      canHandleArchives={canHandleArchives}
      archived={archived}
      backupOptions={backupOptions}
    />
  );
}
