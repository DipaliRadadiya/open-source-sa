"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import { CalendarClock, TriangleAlert } from "lucide-react";
import { describeCron, nextRuns, parseCron, wallClockNow } from "@/lib/cron-jobs/schedule";

const UTC = { timeZone: "UTC" };

export function useScheduleText(expression, timezone) {
  const t = useTranslations("cronJobs.preview");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60000 });

  const cron = parseCron(expression);
  if (!cron) return null;

  const time = ([h, m]) =>
    format.dateTime(new Date(Date.UTC(2000, 0, 1, h, m)), { ...UTC, hour: "numeric", minute: "2-digit" }).replace(/\s/g, "\u00a0");
  const weekday = (d) => format.dateTime(new Date(Date.UTC(2000, 0, 2 + d)), { ...UTC, weekday: "long" });
  const month = (m) => format.dateTime(new Date(Date.UTC(2000, m - 1, 1)), { ...UTC, month: "long" });
  const list = (items, type = "conjunction") => format.list(items, { type });

  const d = describeCron(cron);
  let sentence = null;
  if (d.time) {
    const timeText = {
      everyMinute: () => t("everyMinute"),
      everyMinutes: () => t("everyMinutes", { n: d.time.n }),
      hourly: () => t("hourly", { examples: [0, 1, 2].map((h) => time([h, d.time.minute])).join(", ") }),
      hourlyAt: () => t("hourlyAt", { n: d.time.minutes.length, minutes: list(d.time.minutes.map((m) => `:${String(m).padStart(2, "0")}`)) }),
      everyHours: () =>
        t("everyHours", { n: d.time.n, examples: [0, 1, 2].map((i) => time([i * d.time.n, d.time.minute])).join(", ") }),
      everyBetween: () => t("everyBetween", { n: d.time.n, from: time(d.time.from), to: time(d.time.to) }),
      at: () => t("at", { times: list(d.time.times.map(time)) }),
    }[d.time.kind]();

    const weekdaysText = d.weekdays
      ? d.weekdayRange
        ? t("onWeekdayRange", { from: weekday(d.weekdayRange[0]), to: weekday(d.weekdayRange[1]) })
        : t("onWeekdays", { weekdays: list(d.weekdays.map(weekday)) })
      : null;
    const daysText = d.days ? t("onDays", { count: d.days.length, days: list(d.days.map(String)) }) : null;
    let when = daysText && weekdaysText ? t("daysOrWeekdays", { days: daysText, weekdays: weekdaysText }) : (daysText ?? weekdaysText);
    if (d.months) when = t("inMonths", { days: when ?? t("everyDay"), months: list(d.months.map(month)) });

    sentence =
      d.time.kind === "at"
        ? t("sentenceAt", { days: when ?? t("everyDay"), time: timeText })
        : when
          ? t("sentenceRepeatOn", { time: timeText, days: when })
          : t("sentenceRepeat", { time: timeText });
  }

  const runs = nextRuns(cron, wallClockNow(timezone, now), 3).map((run) =>
    format.dateTime(run, { ...UTC, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
  );

  // A table cell wants the short form: "4 times an hour" (Krishna, 14 Dec: "too much details").
  const short = d.time?.kind === "hourlyAt" && !d.days && !d.weekdays && !d.months ? t("hourlyAtShort", { n: d.time.minutes.length }) : null;

  return { sentence, short, runs, never: runs.length === 0 };
}

export function SchedulePreview({ expression, timezone }) {
  const t = useTranslations("cronJobs.preview");
  const text = useScheduleText(expression, timezone);
  if (!text) return null;

  if (text.never) {
    return (
      <p className="flex items-start gap-1.5 text-xs text-warning">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        {t("never")}
      </p>
    );
  }

  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
      <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 space-y-0.5">
        {text.sentence ? <p className="font-medium">{text.sentence}</p> : null}
        <p className="text-xs text-muted-foreground">
          {t("nextRuns", { runs: text.runs.map((run) => run.replace(/ /g, "\u00a0")).join(" · ") })}
        </p>
      </div>
    </div>
  );
}
