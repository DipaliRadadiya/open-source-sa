import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { DockerDatabasesPanel } from "@/components/docker/docker-databases-panel";
export { DockerResourcesPanel } from "@/components/docker/docker-resources-panel";
export { ContainerAccessCard } from "@/components/applications/container-access-card";

export function ManagementHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
