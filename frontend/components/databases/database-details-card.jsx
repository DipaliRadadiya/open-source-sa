"use client";

import { useState } from "react";
import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { CircleCheck, Database, TriangleAlert } from "lucide-react";
import { useApplicationPicker } from "@/hooks/use-application-picker";
import { Card } from "@/components/ui/card";
import { CardIcon } from "@/components/ui/card-icon";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AttachApplicationDialog } from "@/components/databases/attach-application-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { FACT_LABEL } from "@/lib/theme/facts";

export function DatabaseDetailsCard({
  database,
  engineName,
  engineVersion = null,
  engineDown = false,
  lastExport,
  canManage,
  application = null,
  // Who uses the database and whether it is backed up are still loading.
  pending = false,
  appCoverage = "unknown",
  hasStandaloneBackup = false,
}) {
  const t = useTranslations("databases");
  const tu = useTranslations("databases.usedBy");

  const [open, setOpen] = useState(false);
  const picker = useApplicationPicker(database);

  // A failed coverage check doesn't mean the database is unprotected.
  const notBackedUp = Boolean(application) && (appCoverage === "filesOnly" || appCoverage === "none");
  const attachedButUnknown = database.application_id !== null
    && database.application_id !== undefined
    && application === null;

  const standalone = !application && !attachedButUnknown && hasStandaloneBackup;

  const cells = [
    {
      key: "engine",
      label: t("columns.engine"),
      value: (
        <>
          {engineName}
          {engineVersion ? (
            <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">{engineVersion}</span>
          ) : null}
        </>
      ),
    },
    { key: "users", label: t("columns.users"), value: database.users?.length ?? 0 },
    {
      key: "export",
      label: t("columns.lastExport"),
      value: lastExport === undefined ? "—" : (lastExport ?? t("columns.neverExported")),
    },
    {
      key: "usedBy",
      label: tu("title"),
      action: (
        <ReasonTooltip reason={canManage ? null : DENIED}>
          <button
            type="button"
            disabled={!canManage || pending}
            onClick={() => {
              picker.load();
              setOpen(true);
            }}
            className="text-xs font-medium text-primary underline-offset-4 hover:underline disabled:opacity-50"
          >
            {application || attachedButUnknown ? tu("change") : tu("attach")}
          </button>
        </ReasonTooltip>
      ),
      value: pending ? (
        <Skeleton className="h-5 w-24" />
      ) : application ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={`/applications/${application.id}`}
              prefetch={false}
              className="block truncate underline-offset-4 hover:underline"
            >
              {application.name}
            </Link>
          </TooltipTrigger>
          <TooltipContent side="bottom">{application.name}</TooltipContent>
        </Tooltip>
      ) : attachedButUnknown ? (
        <span className="text-muted-foreground">{tu("unknownSite")}</span>
      ) : (
        <span className="text-muted-foreground">{t("columns.notLinked")}</span>
      ),
    },
  ];

  return (
    <>
      <Card className="@container/details gap-0 overflow-hidden py-0">
        <div className="flex items-center gap-3 border-b px-5 py-3.5">
          <CardIcon icon={Database} />
          <h2 className="text-[15px] font-semibold tracking-tight">{t("detailsTitle")}</h2>
        </div>

        <dl className="grid gap-px bg-border @md/details:grid-cols-2 @3xl/details:grid-cols-4">
          {cells.map((cell) => (
            <div key={cell.key} className="min-w-0 space-y-1 bg-card px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <dt className={FACT_LABEL}>{cell.label}</dt>
                {cell.action ?? null}
              </div>
              <dd className="min-w-0 text-sm font-semibold">{cell.value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex items-start gap-2 border-t px-5 py-3 text-xs text-muted-foreground">
          {pending ? (
            <Skeleton className="mt-px size-3.5 shrink-0 rounded-full" />
          ) : standalone || (application && !notBackedUp) ? (
            <CircleCheck className="mt-px size-3.5 shrink-0 text-success" aria-hidden />
          ) : (
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
          )}
          <div>
            {pending ? <Skeleton className="my-0.5 h-3 w-52 max-w-full" /> : !application
              ? attachedButUnknown ? tu("unknownSite") : tu(standalone ? "standalone" : "noneWarning")
              : appCoverage === "filesOnly"
                ? tu("filesOnly")
                : appCoverage === "none"
                  ? tu("notSetUp")
                  : tu("included")}
            {!pending && notBackedUp ? (
              <>
                {" "}
                <Link href={`/applications/${application.id}/backups`} prefetch={false} className="font-medium text-foreground underline underline-offset-2">
                  {tu("openBackups")}
                </Link>
              </>
            ) : null}
          </div>
        </div>
      </Card>

      {canManage ? (
        <AttachApplicationDialog
          database={database}
          open={open}
          onOpenChange={setOpen}
          {...picker.pickerProps}
        />
      ) : null}
    </>
  );
}
