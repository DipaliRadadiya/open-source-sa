import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";

export { FirewallStatusCard } from "@/components/firewall/firewall-status-card";
export { RulesCard } from "@/components/firewall/rules-card";
export { AddRuleDialog } from "@/components/firewall/add-rule-dialog";

export function FirewallHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
