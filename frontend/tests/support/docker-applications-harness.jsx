import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkerSiteProvider } from "@/components/applications/workers/worker-site-context";

export { ComposeEditor } from "@/components/applications/compose-editor";
export { EnvironmentEditor } from "@/components/applications/environment/environment-editor";
export { EnvironmentHistoryCard } from "@/components/applications/environment/environment-history-card";
export { CreateWorkerDialog } from "@/components/applications/workers/create-worker-dialog";
export { CloneProgress } from "@/components/applications/clone/clone-progress";
export { Fail2banPanel } from "@/components/applications/fail2ban/fail2ban-panel";
export { ContainerCardHarness } from "./container-card-harness.jsx";
export { BackupCardHarness, CommandFieldHarness } from "./docker-fit-harness.jsx";

export function ApplicationHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <WorkerSiteProvider value={{ appRoot: "/home/app/app" }}>{children}</WorkerSiteProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
