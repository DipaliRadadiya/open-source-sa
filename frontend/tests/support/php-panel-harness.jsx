import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UnsavedProvider } from "@/components/ui/unsaved-guard";

export { api } from "@/lib/api/client";
export { PhpCommonSettings } from "@/components/php/php-common-settings";
export { IniEditor } from "@/components/php/ini-editor";
export { ExtensionsCard } from "@/components/php/extensions-card";
export { IonCubeCard } from "@/components/php/ioncube-card";
export { PhpVersionTabs } from "@/components/php/version-tabs";
export { VersionSummary as PhpVersion } from "@/components/php/version-summary";
export { VersionSummary as NodeVersion } from "@/components/node/version-summary";

export function RuntimeHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <UnsavedProvider>{children}</UnsavedProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
