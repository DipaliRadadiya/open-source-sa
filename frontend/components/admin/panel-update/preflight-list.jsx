import { useTranslations, useFormatter } from "next-intl";
import { Check, CircleX, TriangleAlert } from "lucide-react";
import { isUnknownDetail, megabytes, sizeFromValues } from "@/lib/admin/preflight-detail";

const FILL = "grid gap-3 grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]";

function StatusIcon({ passed, advisory = false }) {
  if (passed) return <Check className="size-4 shrink-0 text-success" aria-hidden />;
  return advisory ? (
    <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
  ) : (
    <CircleX className="size-4 shrink-0 text-destructive" aria-hidden />
  );
}

export function PreflightList({ checks, title = null }) {
  const t = useTranslations("panelUpdate");
  const format = useFormatter();
  if (!checks.length) return null;

  const name = (key) => (t.has(`preflight.${key}`) ? t(`preflight.${key}`) : key);
  const shortName = (key) => (t.has(`preflightShort.${key}`) ? t(`preflightShort.${key}`) : name(key));
  // A check that did not pass is named as the problem, never as the positive sentence.
  const failedName = (c) => {
    const group = isUnknownDetail(c.detail) ? "preflightUnknown" : "preflightFailed";
    if (t.has(`${group}.${c.key}`)) return t(`${group}.${c.key}`);
    return t.has(`preflightFailed.${c.key}`) ? t(`preflightFailed.${c.key}`) : name(c.key);
  };
  const tileName = (c) =>
    c.measured.swapMb > 0 && t.has(`preflightShort.${c.key}_swap`)
      ? t(`preflightShort.${c.key}_swap`)
      : shortName(c.key);

  const size = (mb) => {
    const unit = megabytes(mb);
    if (!unit) return null;
    return `${format.number(unit.value, { maximumFractionDigits: unit.maximumFractionDigits })} ${unit.unit}`;
  };

  const withSize = checks.map((c) => ({ ...c, measured: sizeFromValues(c.values), text: c.message ?? c.detail }));
  const failed = withSize.filter((c) => !c.passed && !c.advisory);
  const tiles = withSize.filter((c) => (c.passed || c.advisory) && c.measured);
  const rows = withSize.filter((c) => (c.passed || c.advisory) && !c.measured);
  const gating = checks.filter((c) => !c.advisory);
  const passedCount = gating.filter((c) => c.passed).length;
  const warnings = checks.filter((c) => c.advisory && !c.passed).length;
  const summary = [
    t("requiredCount", { passed: passedCount, total: gating.length }),
    warnings ? t("warningCount", { count: warnings }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium">{title ?? t("preflightTitle")}</p>
        <p className="text-sm tabular-nums text-muted-foreground">
          {summary}
        </p>
      </div>

      {failed.length ? (
        <ul className="space-y-2">
          {failed.map((c) => (
            <li
              key={c.key}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-destructive/30 bg-destructive/[0.05] px-4 py-3"
            >
              <StatusIcon passed={false} />
              <p className="min-w-0 flex-1 text-sm font-medium text-destructive">{failedName(c)}</p>
              {c.measured ? (
                <p className="shrink-0 font-mono text-sm text-destructive">
                  {size(c.measured.haveMb)}
                </p>
              ) : isUnknownDetail(c.detail) ? null : c.text ? (
                <p className="min-w-0 basis-full pl-7 text-xs [overflow-wrap:anywhere] text-muted-foreground">
                  {c.text}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {tiles.length ? (
        <div className={FILL}>
          {tiles.map((c) => (
            <div key={c.key} className="rounded-xl border bg-muted/25 px-4 py-3">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
                  {tileName(c)}
                </p>
                <StatusIcon passed={c.passed} advisory={c.advisory} />
              </div>
              <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <p className="font-mono text-base leading-none font-semibold tracking-tight">
                  {size(c.measured.haveMb)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {c.passed
                    ? t(c.measured.kind === "free" ? "captionFree" : "captionAvailable", {
                        need: size(c.measured.needMb),
                      })
                    : t("captionRecommended", { need: size(c.measured.needMb) })}
                </p>
              </div>
              {c.passed ? null : (
                <p className="mt-1.5 text-xs font-medium text-warning">{t("advisoryNote")}</p>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {rows.length ? (
        <ul className={FILL}>
          {rows.map((c) => (
            <li
              key={c.key}
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border px-4 py-3 text-sm"
            >
              <StatusIcon passed={c.passed} advisory={c.advisory} />
              <span className="min-w-0 flex-1">{c.passed ? name(c.key) : failedName(c)}</span>
              {isUnknownDetail(c.detail) ? null : c.text ? (
                <span className="min-w-0 basis-full text-xs break-words text-muted-foreground sm:ml-auto sm:basis-auto">
                  {c.text}
                </span>
              ) : null}
              {c.passed ? null : (
                <span className="basis-full pl-6.5 text-xs font-medium text-warning">
                  {t("advisoryNote")}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
