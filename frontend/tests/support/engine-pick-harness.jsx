import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EngineState } from "@/components/databases/engine-state";

export function EngineStateHarness({ messages, ...props }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <EngineState canManage {...props} />
      </TooltipProvider>
    </IntlProvider>
  );
}
