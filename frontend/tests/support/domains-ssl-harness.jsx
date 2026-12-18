import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DomainsSection } from "@/components/applications/domains/domains-section";
import { SslSection } from "@/components/applications/domains/ssl-section";

export function DomainHarness({ messages, domains, ...props }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        {domains ? (
          <DomainsSection appId={3} domains={domains} {...props} />
        ) : (
          <SslSection appId={3} {...props} />
        )}
      </TooltipProvider>
    </IntlProvider>
  );
}
