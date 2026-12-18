import { useTranslations } from "next-intl";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { CronjobActiveSwitch } from "@/components/cron-jobs/cronjob-active-switch";
import { CronjobRowActions } from "@/components/cron-jobs/cronjob-row-actions";
import { CronjobPhpNote } from "@/components/cron-jobs/cronjob-php-note";
import {
  CronjobName,
  CronjobNextRun,
  CronjobRunAs,
  CronjobSchedule,
} from "@/components/cron-jobs/cronjobs-table";
import { CronjobLastRun } from "@/components/cron-jobs/cronjob-last-run";
import { timezoneLabel } from "@/lib/format/timezone";

export function CronjobsCards({
  runAs,
  prevPage = null,
  canViewLogs = false,
  jobs,
  canManage = false,
  schedulePresets = [],
  commandPresets = [],
  applications = [],
  placeholder,
  timezone,
  onDuplicate,
  historySupported = false,
}) {
  const t = useTranslations("cronJobs");

  return (
    <CardList className="sm:grid-cols-1">
      {jobs.map((job) => (
        <CardListItem key={job.id}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <CronjobName job={job} />
              <p className="line-clamp-3 font-mono text-xs break-all text-muted-foreground">
                {job.command}
              </p>
              <CronjobPhpNote job={job} applications={applications} className="mt-1" />
            </div>
            <div className="-me-2 -mt-1 shrink-0">
              <CronjobRowActions
                job={job}
                schedulePresets={schedulePresets}
                commandPresets={commandPresets}
                applications={applications}
                placeholder={placeholder}
                timezone={timezone}
                onDuplicate={onDuplicate}
                runAs={runAs}
                prevPage={prevPage}
                canManage={canManage}
                canViewLogs={canViewLogs}
                historySupported={historySupported}
              />
            </div>
          </div>

          {/* Central's card facts; `wide` keeps the long schedule two a row until a 56rem card. */}
          <CardFactCells
            wide
            items={[
              { key: "schedule", label: t("columns.schedule"), children: <CronjobSchedule job={job} presets={schedulePresets} /> },
              {
                key: "next",
                label: (
                  <>
                    {t("columns.nextRun")}
                    {timezone ? <span className="block normal-case tracking-normal">{timezoneLabel(timezone)}</span> : null}
                  </>
                ),
                children: <CronjobNextRun job={job} />,
              },
              historySupported ? { key: "last", label: t("lastRun.column"), children: <CronjobLastRun job={job} /> } : null,
              { key: "runAs", label: t("columns.runAs"), children: <CronjobRunAs job={job} /> },
              { key: "active", label: t("columns.active"), children: <CronjobActiveSwitch job={job} canManage={canManage} prevPage={prevPage} /> },
            ]}
          />
        </CardListItem>
      ))}
    </CardList>
  );
}
