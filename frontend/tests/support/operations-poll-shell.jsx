import { IntlProvider } from "use-intl";
import { RebootRequiredBanner } from "@/components/sections/reboot-required-banner";
import { ServerRestartProvider } from "@/components/sections/server-restart-overlay";

export function RestartNotice({ locale, messages }) {
  return (
    <IntlProvider locale={locale} messages={messages} timeZone="UTC">
      <ServerRestartProvider>
        <RebootRequiredBanner canManage />
      </ServerRestartProvider>
    </IntlProvider>
  );
}
