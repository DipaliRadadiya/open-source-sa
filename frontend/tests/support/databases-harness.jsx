import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UnsavedProvider } from "@/components/ui/unsaved-guard";

export { AdminerButton } from "@/components/databases/adminer-button";
export { ConnectionDialog } from "@/components/databases/connection-dialog";
export { CreateDatabaseDialog } from "@/components/databases/create-database-dialog";
export { DatabaseExports } from "@/components/databases/database-exports";
export { DatabaseImport } from "@/components/databases/database-import";
export { DatabaseInstallProgress } from "@/components/databases/database-install-progress";
export { DatabaseRowActions } from "@/components/databases/database-row-actions";
export { DatabasesCards } from "@/components/databases/databases-cards";
export { DatabasesTable } from "@/components/databases/databases-table";
export { EditUserDialog } from "@/components/databases/edit-user-dialog";
export { EngineBar } from "@/components/databases/engine-bar";
export { EngineState } from "@/components/databases/engine-state";
export { PhpmyadminButton } from "@/components/databases/phpmyadmin-button";
export { RemoteAccessNotes } from "@/components/databases/remote-access-note";
export { RootPasswordDialog } from "@/components/databases/root-password-dialog";
export { UntrackedBanner } from "@/components/databases/untracked-banner";
export { RootLockButton } from "@/components/applications/root-lock-button";

export function DatabaseHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <UnsavedProvider>{children}</UnsavedProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
