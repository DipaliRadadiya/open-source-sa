import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "@/messages/en.json";

export { api } from "@/lib/api/client";
export { OperationsIndicator } from "@/components/sections/operations-indicator";
export { usePoll } from "@/hooks/use-poll";

export function Providers({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
