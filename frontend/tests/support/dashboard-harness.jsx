import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import messages from "../../messages/en.json";

export { ApplicationStatusBadge, ApplicationStatusNotes } from "@/components/applications/application-status-badge";
export { AttentionPanel } from "@/components/dashboard/attention-panel";
export { DashboardOverview } from "@/components/dashboard/dashboard-overview";
export { GettingStarted } from "@/components/dashboard/getting-started";
export { ProcessTable } from "@/components/dashboard/process-table";
export { ServerInfoCard } from "@/components/dashboard/server-info-card";
export { StatCards } from "@/components/dashboard/stat-cards";

export function DashboardProviders({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
