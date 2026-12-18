import { getFormatter, getTranslations } from "next-intl/server";
import { CircleCheck, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getErrorLogs,
  linesFromSearchParams,
  referenceFromSearchParams,
} from "@/lib/admin/get-error-logs";
import { groupErrorLogs } from "@/lib/admin/group-error-logs";
import { ErrorLogPanel } from "@/components/admin/error-logs/error-log-panel";
import { LoadFailed } from "@/components/data-table/load-failed";
import { NavTransitionProvider } from "@/components/data-table/nav-transition";
import { PageHeader } from "@/components/ui/page-header";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await getTranslations("errorLogs");
  return { title: t("title") };
}

export default async function AdminErrorLogsPage({ searchParams }) {
  const sp = await searchParams;
  const lines = linesFromSearchParams(sp);
  const reference = referenceFromSearchParams(sp);

  const [t, format, { data, failed, status, failure, message }] = await Promise.all([
    getTranslations("errorLogs"),
    getFormatter(),
    getErrorLogs(lines, reference),
  ]);

  const entries = data?.error_logs ?? [];
  const groups = groupErrorLogs(entries);

  const healthy = groups.length === 0 && !reference;
  const showSummary = groups.length > 0 || !reference;

  const now = new Date();

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} />

      {failed ? (
        <LoadFailed status={status} failure={failure} message={message} />
      ) : (
        <>
          {showSummary ? (
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border bg-muted/40 p-4">
            <span
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset",
                healthy ? "from-success/20 to-success/[0.06] ring-success/20 text-success" : "from-destructive/20 to-destructive/[0.06] ring-destructive/20 text-destructive",
              )}
            >
              {healthy ? (
                <CircleCheck className="size-6 text-success" aria-hidden />
              ) : (
                <ShieldAlert className="size-6 text-destructive" aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {healthy
                  ? t("summary.healthy")
                  : t("summary.counts", { kinds: groups.length, total: entries.length })}
              </p>
              <p className="text-sm text-muted-foreground">
                {healthy
                  ? t("summary.healthyHint")
                  : t("summary.lastSeen", {
                      when: groups[0]?.last
                        ? format.relativeTime(groups[0].last, now)
                        : t("unknownTime"),
                    })}
              </p>
              {healthy ? (
                <p className="mt-1 text-sm text-muted-foreground">{t("summary.excluded")}</p>
              ) : null}
            </div>
          </div>
          ) : null}

          <NavTransitionProvider>
            <ErrorLogPanel
              groups={groups}
              now={now}
              truncated={Boolean(data?.meta?.truncated)}
              lines={lines}
              reference={reference}
            />
          </NavTransitionProvider>
        </>
      )}
    </div>
  );
}
