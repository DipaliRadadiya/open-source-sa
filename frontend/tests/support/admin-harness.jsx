import { IntlProvider } from "use-intl";
import { BrandingProvider } from "@/components/branding-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DEFAULT_BRANDING } from "@/lib/branding/merge-branding";
import messages from "../../messages/en.json";

export { RetentionButton } from "@/components/admin/activity/retention-button";
export { CentralPanel } from "@/components/admin/central/central-panel";
export { ActivityFeed } from "@/components/admin/dashboard/activity-feed";
export { PanelUpdatePanel } from "@/components/admin/panel-update/panel-update-panel";
export { AdminSummary } from "@/components/admin/dashboard/admin-summary";
export { PermissionMatrix } from "@/components/admin/roles/permission-matrix";
export { FirstRunCredentials } from "@/components/applications/first-run-credentials";
export { CentralSignIn } from "@/components/forms/central-sign-in";

export function AdminProviders({ children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <BrandingProvider branding={DEFAULT_BRANDING}>
        <TooltipProvider>{children}</TooltipProvider>
      </BrandingProvider>
    </IntlProvider>
  );
}
