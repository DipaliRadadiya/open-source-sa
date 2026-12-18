import { useState } from "react";
import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { JailsCard } from "@/components/fail2ban/jails-card";

export { BannedCard } from "@/components/fail2ban/banned-card";
export { BanRulesCard } from "@/components/fail2ban/ban-rules-card";
export { IgnoreListCard } from "@/components/fail2ban/ignore-list-card";

export function Jails(props) {
  const [asked, setAsked] = useState({});
  return <JailsCard asked={asked} onAskedChange={setAsked} {...props} />;
}

export function Fail2banHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}
