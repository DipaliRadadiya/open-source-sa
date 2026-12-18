import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkerSiteProvider } from "@/components/applications/workers/worker-site-context";

export { CreateWorkerDialog } from "@/components/applications/workers/create-worker-dialog";
export { EditWorkerDialog } from "@/components/applications/workers/edit-worker-dialog";

export function WorkerHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <WorkerSiteProvider value={{ appRoot: "/home/siteuser/site" }}>{children}</WorkerSiteProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
