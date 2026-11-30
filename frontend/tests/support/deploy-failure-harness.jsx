import { IntlProvider } from "use-intl";
import { useRef } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DeployCard } from "@/components/applications/deployment/deploy-card";
import { DeployHistoryCard } from "@/components/applications/deployment/deploy-history-card";
import { SourceCard } from "@/components/applications/source-card";
import { DeploymentPanel } from "@/components/applications/deployment/deployment-panel";

export function DeployCardHarness({ messages, application, onShowBuildLog }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DeployCard application={application} deploying={false} canManage onDeploy={() => {}} onShowBuildLog={onShowBuildLog} />
      </TooltipProvider>
    </IntlProvider>
  );
}

export function SourceCardHarness({ messages, application }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <SourceCard application={application} canDeploy />
      </TooltipProvider>
    </IntlProvider>
  );
}

export function HistoryHarness({ messages, deployments }) {
  const ref = useRef(null);
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DeployHistoryCard ref={ref} applicationId={1} deployments={deployments} />
      </TooltipProvider>
    </IntlProvider>
  );
}

export function PanelHarness({ messages, application, deployments }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DeploymentPanel application={application} deployments={deployments} providers={[]} canManage />
      </TooltipProvider>
    </IntlProvider>
  );
}
