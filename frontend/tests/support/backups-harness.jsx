import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { BackupCard } from "@/components/applications/backup-card";
export { TurnOffBackupsDialog } from "@/components/applications/backups/turn-off-backups-dialog";
export { RestoreBackupDialog } from "@/components/applications/environment/restore-backup-dialog";
export { RestoreFileBackupDialog } from "@/components/applications/files/restore-file-backup-dialog";
export { ActiveRestore } from "@/components/backups/active-restore";
export { BackupsHistory } from "@/components/backups/backups-history";
export { BackupsHistoryTable } from "@/components/backups/backups-history-table";
export { CoverageCards } from "@/components/backups/coverage-cards";
export { CoverageTable } from "@/components/backups/coverage-table";
export { DownloadBackupButton } from "@/components/backups/download-backup-button";
export { RestoreDialog } from "@/components/backups/restore-dialog";
export { SetupBackupsDialog } from "@/components/backups/setup-backups-dialog";

export function BackupsHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
