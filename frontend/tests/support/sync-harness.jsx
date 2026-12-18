import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "@/messages/en.json";

export { api } from "@/lib/api/client";
export { SyncPanel } from "@/components/sync/sync-panel";
export { SyncResults } from "@/components/sync/sync-results";
export { AdoptDialog } from "@/components/sync/adopt-dialog";
export { ignoreKeySet, typesPresent } from "@/lib/server/sync-selection";

export function Providers({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
