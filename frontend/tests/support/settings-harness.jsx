import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CleanupPanel } from "@/components/disk-cleaner/cleanup-panel";
import { DiskSummary } from "@/components/disk-cleaner/disk-summary";
import { KeepProvider } from "@/components/disk-cleaner/keep-context";

export { RedisForm } from "@/components/settings/redis-form";
export { GeneralForm } from "@/components/settings/general-form";
export { SettingsTabs } from "@/components/settings/settings-tabs";
export { ScheduleCard } from "@/components/disk-cleaner/schedule-card";

export function SettingsHarness({ messages, children }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}

export function Cleanup({ categories, keepDays, canManage }) {
  return (
    <KeepProvider initial={keepDays?.recommended ?? null}>
      <DiskSummary categories={categories} disk={{ percent: 75 }} />
      <CleanupPanel categories={categories} keepDays={keepDays} canManage={canManage} />
    </KeepProvider>
  );
}
