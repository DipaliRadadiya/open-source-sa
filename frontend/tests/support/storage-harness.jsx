import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { api } from "@/lib/api/client";
export { DownloadBackupButton } from "@/components/backups/download-backup-button";
export { ConnectDestinationDialog } from "@/components/integrations/storage/connect-dialog";
export { DestinationCard } from "@/components/integrations/storage/destination-row";
export { DestinationsCard } from "@/components/integrations/storage/destinations-card";
export { EditDestinationDialog } from "@/components/integrations/storage/edit-dialog";
export { GoogleDriveCallback } from "@/components/integrations/storage/google-drive-callback";

export function StorageHarness({ children, messages }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
