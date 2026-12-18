import { IntlProvider } from "use-intl";
import { BrandingProvider } from "@/components/branding-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

export { api } from "@/lib/api/client";
export { AttentionList } from "@/components/applications/app-status-tiles";
export { ApplicationRowActions } from "@/components/applications/application-row-actions";
export { ApplicationStatusBadge } from "@/components/applications/application-status-badge";
export { ApplicationsTable } from "@/components/applications/applications-table";
export { CreateApplicationForm } from "@/components/applications/create-application-form";
export { ProcessCard } from "@/components/applications/process-card";
export { SiteFactsCard } from "@/components/applications/site-facts-card";
export { SiteTypeLogo } from "@/components/applications/site-type-logo";
export { SiteTypePicker } from "@/components/applications/site-type-picker";
export { UpdateCard } from "@/components/applications/update-card";

export function ApplicationProviders({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <BrandingProvider branding={{ name: "Panel" }}>
        <TooltipProvider>{children}</TooltipProvider>
      </BrandingProvider>
    </IntlProvider>
  );
}
