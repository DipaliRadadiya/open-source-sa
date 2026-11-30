import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DatabaseRowActions } from "@/components/databases/database-row-actions";

export function RowActionsHarness({ messages, ...props }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DatabaseRowActions canManage showManage={false} {...props} />
      </TooltipProvider>
    </IntlProvider>
  );
}
