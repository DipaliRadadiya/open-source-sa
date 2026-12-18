import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { FacetSelect } from "@/components/data-table/facet-select";
import { RefreshButton } from "@/components/data-table/refresh-button";

export function CronjobsToolbar({
  systemUsers = [],
  cronjobs = [],
  usernames = null,
  canManage = false,
  onCreate,
}) {
  const t = useTranslations("cronJobs");

  const managed = new Set(systemUsers.map((u) => u.username));
  const names = usernames ?? [...new Set(cronjobs.filter((job) => !job.system_user).map((job) => job.username))];
  const unmanaged = names.filter((name) => !managed.has(name)).sort();

  const userOptions = [
    ...systemUsers.map((u) => ({ value: u.username, label: u.username })),
    ...unmanaged.map((name) => ({
      value: name,
      label: `${name} · ${t("unmanaged")}`,
    })),
  ];

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <FacetSelect
          paramKey="user"
          allLabel={t("filter.allUsers")}
          options={userOptions}
          className="w-full sm:w-64"
          label={t("columns.runAs")}
        />
        <FacetSelect
          paramKey="active"
          allLabel={t("filter.allStatuses")}
          options={[
            { value: "true", label: t("filter.active") },
            { value: "false", label: t("filter.paused") },
          ]}
          className="w-full sm:w-44"
          label={t("filter.statusLabel")}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <RefreshButton />
        <ReasonTooltip reason={canManage ? null : DENIED}>
          <Button disabled={!canManage} onClick={onCreate} data-cron-add>
            <Plus className="size-4" />
            {t("addJob")}
          </Button>
        </ReasonTooltip>
      </div>
    </div>
  );
}
