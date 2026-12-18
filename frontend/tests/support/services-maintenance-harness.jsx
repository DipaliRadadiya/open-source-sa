import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ServerRestartProvider } from "@/components/sections/server-restart-overlay";
import { MaintenanceCard } from "@/components/settings/maintenance-card";

export { api } from "@/lib/api/client";

export function MaintenanceHarness({ messages, ...props }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <ServerRestartProvider>
          <MaintenanceCard {...props} />
        </ServerRestartProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
