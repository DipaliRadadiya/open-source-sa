import { useState } from "react";
import { ROW_TEXT, RowAction } from "@/components/data-table/row-actions";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlert, History, RotateCw, Trash2 } from "lucide-react";
import { formatBytes } from "@/lib/format/bytes";
import { apiDuration } from "@/lib/format/api-date";
import { backupFailureText } from "@/lib/backups/reason";
import { BACKUP_IN_FLIGHT } from "@/lib/schemas/backup";
import { Button } from "@/components/ui/button";
import { ActionIcon } from "@/components/ui/action-icon";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { BackupStatusBadge, SafetyBadge } from "@/components/backups/backup-status-badge";
import { DownloadBackupButton } from "@/components/backups/download-backup-button";
import { restoreBlocker } from "@/lib/backups/restore-blocker";
import { backupSubject } from "@/lib/backups/backup-subject";
import { ArchivedBadge, subjectLine } from "@/components/backups/backups-history-table";
import { sizeNote } from "@/components/backups/backups-history-table";
import { DeleteBackupsDialog } from "@/components/backups/delete-backups-dialog";
import { backupTypeLabel } from "@/lib/backups/type-label";
import { DENIED } from "@/components/ui/reason-tooltip";

export function BackupsCards({
  backups,
  canRestore,
  canRun,
  onRestore,
  onRetry,
  onClear,
  busyId,
  retryBlockedFor = null,
  retryable = null,
  canClear = false,
  showSite = true,
  restoreInFlight = false,
  canDelete = false,
  onDeleted,
  subject = "application",
  canDownload,
  showRestore = true,
}) {
  const t = useTranslations("backups.history");
  const tr = useTranslations("backups.restore");
  const format = useFormatter();
  const [deleting, setDeleting] = useState(null);

  return (
    <>
    <CardList className="sm:grid-cols-1">
      {backups.map((backup) => {
        const duration = apiDuration(backup.started_at, backup.finished_at);
        const blocker = !showRestore
          ? null
          : canRestore
          ? restoreBlocker(backup, tr, restoreInFlight, subject === "database")
          : DENIED;
        const about = backupSubject(backup);

        return (
          <CardListItem key={backup.id}>
            {/* The subject with its status under it, the buttons on its right (under it when they
                don't fit), then the facts to the card's edge (Krishna, 17 Dec: no footer of buttons
                under a gap). */}
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-48 space-y-1.5">
                {showSite ? (
                  <div className="min-w-0">
                    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                      <span className="break-words">{about.name ?? t("unknownApplication")}</span>
                      {about.archived ? <ArchivedBadge /> : null}
                    </p>
                    <p className="text-xs break-all text-muted-foreground">{subjectLine(about, t)}</p>
                  </div>
                ) : (
                  <p className="min-w-0 break-words font-medium">{backupTypeLabel(backup, t)}</p>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <BackupStatusBadge backup={backup} />
                  {backup.is_safety ? <SafetyBadge /> : null}
                </div>
              </div>
              {/* Row actions as on Central: text, icons, then the red one. */}
              <div className="ms-auto flex flex-wrap items-center justify-end gap-1.5">
                {["pending", "running"].includes(backup.status) ? (
                  canClear && backup.clearable ? (
                    <Button variant="ghost" className={ROW_TEXT} disabled={busyId === backup.id} onClick={() => onClear?.(backup)}>
                      <ActionIcon icon={CircleAlert} pending={busyId === backup.id} className="size-4" />
                      {t("clear.action")}
                    </Button>
                  ) : null
                ) : backup.status === "failed" ? (
                  canRun && (retryable?.(backup) ?? true) ? (
                    <Button
                      variant="ghost"
                      className={ROW_TEXT}
                      disabled={busyId === backup.id || Boolean(retryBlockedFor?.(backup))}
                      disabledReason={retryBlockedFor?.(backup) ?? null}
                      onClick={() => onRetry(backup)}
                    >
                      <ActionIcon icon={RotateCw} pending={busyId === backup.id} className="size-4" />
                      {t("retry")}
                    </Button>
                  ) : null
                ) : null}

                <DownloadBackupButton backup={backup} canDownload={canDownload ?? canRestore} />

                {showRestore && !["pending", "running", "failed"].includes(backup.status) ? (
                  <RowAction icon={History} label={t("restoreShort")} reason={blocker} onClick={() => onRestore(backup)} />
                ) : null}

                {canDelete && !BACKUP_IN_FLIGHT.includes(backup.status) ? (
                  <RowAction icon={Trash2} danger label={t("delete.action")} onClick={() => setDeleting(backup)} />
                ) : null}
              </div>
            </div>

            {backup.status === "failed" ? (
              <p className="text-xs text-muted-foreground">{backupFailureText(backup, t("unknownReason"))}</p>
            ) : blocker && blocker !== DENIED ? (
              <p className="text-xs text-muted-foreground">{blocker}</p>
            ) : null}

            <CardFactCells
              items={[
                showSite ? { key: "type", label: t("columns.type"), children: backupTypeLabel(backup, t) } : null,
                {
                  key: "when",
                  label: t("columns.when"),
                  children: (
                    <span className="grid gap-0.5">
                      <span className="tabular-nums">{backup.created_at_human ?? backup.created_at}</span>
                      {duration ? <span className="text-xs tabular-nums text-muted-foreground">{duration}</span> : null}
                    </span>
                  ),
                },
                { key: "size", label: t("columns.size"), children: backup.size_bytes ? formatBytes(backup.size_bytes, format) : sizeNote(backup, t) },
                backup.storage_destination_name !== undefined
                  ? { key: "destination", label: t("columns.destination"), children: <span>{backup.storage_destination_name ?? "—"}</span> }
                  : null,
              ]}
            />
          </CardListItem>
        );
      })}
    </CardList>

    <DeleteBackupsDialog
      open={Boolean(deleting)}
      onOpenChange={(open) => (open ? null : setDeleting(null))}
      backups={deleting ? [deleting] : []}
      onDeleted={(ids) => onDeleted?.(ids)}
    />
    </>
  );
}
