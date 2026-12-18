import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "@/messages/en.json";
import { BrandingProvider } from "@/components/branding-provider";

export { api } from "@/lib/api/client";
export { ConnectDialog } from "@/components/integrations/git/connect-dialog";
export { DisconnectDialog } from "@/components/integrations/git/disconnect-dialog";

export function Providers({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <BrandingProvider branding={{ name: "Acme Panel" }}>
        <TooltipProvider>{children}</TooltipProvider>
      </BrandingProvider>
    </IntlProvider>
  );
}
