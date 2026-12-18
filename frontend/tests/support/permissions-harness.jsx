import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { CardSaveFooter } from "@/components/ui/card-save-footer";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { DENIED, DisabledReasonProvider } from "@/components/ui/reason-tooltip";
import messages from "@/messages/en.json";

export { getCurrentUser } from "@/lib/auth/get-current-user";
export { PermissionDenied } from "@/components/sections/permission-denied";

export function SettingsHarness({ denied = false, blockedReason, enabled = true }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <DisabledReasonProvider denied={denied}>
          <Input aria-label="Server name" defaultValue="staging" disabled={denied} />
          <Switch aria-label="Logging" checked={enabled} disabled={denied} />
          <Button disabled={denied}>Reset settings</Button>
        </DisabledReasonProvider>
        <Button disabledReason={denied ? DENIED : null}>Delete</Button>
        <CardSaveFooter dirty saveReason={denied ? DENIED : blockedReason} onDiscard={() => {}} />
      </TooltipProvider>
    </IntlProvider>
  );
}
