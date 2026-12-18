import { IntlProvider } from "use-intl";
import { BrandingProvider } from "@/components/branding-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

export { DomainsSslTabs } from "@/components/applications/domains/domains-ssl-tabs";
export { PushStagingDialog } from "@/components/applications/staging/push-staging-dialog";
export { DownloadBackupButton } from "@/components/backups/download-backup-button";
export { LoadFailed } from "@/components/data-table/load-failed";
export { DatabaseTabs } from "@/components/databases/database-tabs";
export { DeleteDatabaseDialog } from "@/components/databases/delete-database-dialog";
export { useEngineInstallPolling } from "@/components/databases/use-engine-install-polling";
export { ConnectForm } from "@/components/integrations/git/connect-form";
export { DestinationCard } from "@/components/integrations/storage/destination-row";
export { CardSaveFooter } from "@/components/ui/card-save-footer";
export { InfoHint } from "@/components/ui/info-hint";
export { DENIED } from "@/components/ui/reason-tooltip";
export { api } from "@/lib/api/client";
export { probeDestination } from "@/lib/storage/probe";

export function Providers({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <BrandingProvider branding={{ name: "ServerAvatar" }}>
        <TooltipProvider>{children}</TooltipProvider>
      </BrandingProvider>
    </IntlProvider>
  );
}
