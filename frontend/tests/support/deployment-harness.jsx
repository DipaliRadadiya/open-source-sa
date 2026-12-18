import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DeploymentPanel } from "@/components/applications/deployment/deployment-panel";

export { DeployCardHarness, HistoryHarness, SourceCardHarness } from "./deploy-failure-harness.jsx";
export { requests } from "./deployment-api-stub.js";

export function PanelHarness({ messages, ...props }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DeploymentPanel canManage providers={[]} {...props} />
      </TooltipProvider>
    </IntlProvider>
  );
}
