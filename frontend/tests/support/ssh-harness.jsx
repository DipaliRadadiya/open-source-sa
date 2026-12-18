import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "@/messages/en.json";

export { api } from "@/lib/api/client";
export { SshForm } from "@/components/settings/ssh-form";
export { SshManagement } from "@/components/ssh/ssh-management";
export { RemoveSshKeyDialog } from "@/components/ssh/remove-ssh-key-dialog";

export function Providers({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
