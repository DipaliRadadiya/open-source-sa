import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { api } from "@/lib/api/client";
export { runServiceAction, SCHEDULED_TIMING } from "@/lib/api/services";
export { Badge } from "@/components/ui/badge";
export { ServiceActions } from "@/components/services/service-actions";
export { ServiceBootSwitch } from "@/components/services/service-boot-switch";
export { ServiceStatusBadge } from "@/components/services/service-status-badge";
export { ServicesTable } from "@/components/services/services-table";
export { ServicesPanel } from "@/components/services/services-panel";

export function ServicesHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
