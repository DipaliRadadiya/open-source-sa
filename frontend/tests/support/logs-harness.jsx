import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { ErrorLogPanel } from "@/components/admin/error-logs/error-log-panel";
export { ApplicationLogsPanel } from "@/components/applications/logs/application-logs-panel";
export { LogsPanel } from "@/components/logs/logs-panel";
export { api } from "@/lib/api/client";

export function LogsHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
