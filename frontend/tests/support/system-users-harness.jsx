import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "@/messages/en.json";

export { api } from "@/lib/api/client";
export { AccessSwitch } from "@/components/system-users/access-switch";
export { CreateSystemUserDialog } from "@/components/system-users/create-system-user-dialog";
export { KeysLink } from "@/components/system-users/keys-link";
export { BulkDeleteDialog } from "@/components/system-users/bulk-delete-dialog";
export { SystemUserPasswordDialog } from "@/components/system-users/system-user-password-dialog";

export function Providers({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
