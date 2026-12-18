import { IntlProvider } from "use-intl";
import { BrandingProvider } from "@/components/branding-provider";
import { ApplicationNav, ApplicationNavProvider } from "@/components/sections/application-nav";
import { AppSidebar } from "@/components/sections/app-sidebar";
import { AppBreadcrumb } from "@/components/sections/app-breadcrumb";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

export { ShortcutHint } from "@/components/ui/shortcut-hint";
export { RememberPath } from "@/components/remember-path";
export { LAST_PATH_KEY, takeRememberedPath } from "@/lib/auth/last-path";
export { redirectOutOfRange } from "@/lib/tables/redirect-out-of-range";

const branding = { name: "Control panel", logo: "/logo.svg" };

export function Navigation({ messages, items, initialGroups, application, breadcrumb = false }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <BrandingProvider branding={branding}>
        <TooltipProvider>
          <SidebarProvider>
            <ApplicationNavProvider>
              {application && <ApplicationNav items={items} application={application} />}
              <AppSidebar items={items} initialGroups={initialGroups} />
              {breadcrumb && <AppBreadcrumb items={items} />}
            </ApplicationNavProvider>
          </SidebarProvider>
        </TooltipProvider>
      </BrandingProvider>
    </IntlProvider>
  );
}
