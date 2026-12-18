import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { api } from "@/lib/api/client";
export { CloneNextSteps } from "@/components/applications/clone/clone-progress";
export { EnvironmentHistoryCard } from "@/components/applications/environment/environment-history-card";
export { MagicLoginLauncher } from "@/components/applications/magic-login-launcher";
export { PauseApplicationDialog } from "@/components/applications/pause-application-dialog";
export { StagingPanel } from "@/components/applications/staging/staging-panel";
export { WebConfigEditor } from "@/components/applications/web-config/web-config-editor";

export function Harness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
