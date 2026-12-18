import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UnsavedProvider, useUnsaved, useWatchUnsaved } from "@/components/ui/unsaved-guard";

export { ApplicationOriginBadge } from "@/components/applications/application-origin-badge";
export { ApplicationStatusBadge, ApplicationStatusDot } from "@/components/applications/application-status-badge";
export { CreateApplicationButton } from "@/components/applications/create-application-button";
export { KillProcessButton } from "@/components/dashboard/kill-process-button";
export { DataTablePagination } from "@/components/data-table/data-table-pagination";
export { SessionExpiredNote } from "@/components/forms/session-expired-note";
export { UsedByCell } from "@/components/runtime/versions-table";
export { PanelUnavailableCard } from "@/components/sections/panel-unavailable";
export { RequestFailedCard } from "@/components/sections/request-failed";
export { Button } from "@/components/ui/button";
export { DataTable } from "@/components/ui/data-table";
export { killProcess } from "@/lib/api/server-metrics";
export { rememberPath, takeRememberedPath } from "@/lib/auth/last-path";
export { readPerPage, savePerPage } from "@/lib/tables/per-page-cookie";

export function Providers({ children, messages }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>{children}</TooltipProvider>
    </IntlProvider>
  );
}

function LeaveButton({ dirty, onLeave }) {
  useWatchUnsaved("profile", dirty);
  const { guardAction } = useUnsaved();
  function leave() {
    if (!guardAction(onLeave)) onLeave();
  }
  return <button type="button" onClick={leave}>Sign out</button>;
}

export function GuardedForm(props) {
  return (
    <UnsavedProvider>
      <LeaveButton {...props} />
    </UnsavedProvider>
  );
}
