"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Check, Lock, Plus, Rocket, X } from "lucide-react";
import Link from "@/components/ui/app-link";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

// The database is offered while the server is set up, so it is not a step here (Krishna, 17 Dec).
const STEPS = ["server", "app", "https"];
const ICONS = { app: Rocket, https: Lock };

// Krishna, 17 Dec: the full checklist took half the page on a new server. As on Central's server
// Next steps: one head row (title, the steps as marks, Hide) and only the step to do now under it.
// Hide is remembered in this browser; the card also goes once the first application exists.
const KEY = "panel.getting-started";
const listeners = new Set();
const subscribe = (onChange) => {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
};
const readHidden = () => {
  try {
    return window.localStorage.getItem(KEY) === "hidden";
  } catch {
    return false;
  }
};
function hide() {
  try {
    window.localStorage.setItem(KEY, "hidden");
  } catch {
    // Storage blocked: hidden until the page is left.
  }
  listeners.forEach((listener) => listener());
}

export function GettingStarted({ done = 1, sslHref = null, canCreate = false, ip = null }) {
  const t = useTranslations("serverDashboard.start");
  const tApplications = useTranslations("applications");
  const tSsl = useTranslations("applications.domains.ssl");
  const DONE = Math.min(done, STEPS.length - 1);
  const CURRENT = STEPS[DONE];
  const Icon = ICONS[CURRENT] ?? Rocket;
  // null on the server: render nothing there, so a hidden card never flashes in.
  const hidden = useSyncExternalStore(subscribe, readHidden, () => null);
  if (hidden !== false) return null;

  return (
    <Card className="@container/start gap-0 overflow-hidden py-0">
      <div className="flex items-center gap-x-4 gap-y-2 border-b py-2 ps-5 pe-2">
        <h2 className="shrink-0 text-sm font-semibold">{t("title")}</h2>
        <ol aria-label={t("stepOf", { step: DONE + 1, total: STEPS.length })} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 @max-[44rem]/start:hidden">
          {STEPS.map((key, index) => (
            <li key={key} className="flex min-w-0 items-center gap-2 text-sm" aria-current={key === CURRENT ? "step" : undefined}>
              {index > 0 ? <span aria-hidden className={cn("h-px w-4 shrink-0", index <= DONE ? "bg-success/60" : "bg-border")} /> : null}
              <Mark done={index < DONE} current={key === CURRENT} number={index + 1} />
              <span className={key === CURRENT ? "font-semibold" : "text-muted-foreground @max-[52rem]/start:sr-only"}>{t(`${key}.title`)}</span>
            </li>
          ))}
        </ol>
        {/* Narrow: where it is in words instead of the row. */}
        <span className="hidden min-w-0 flex-1 text-sm text-muted-foreground @max-[44rem]/start:inline">
          {t("stepOf", { step: DONE + 1, total: STEPS.length })}
        </span>
        <Button type="button" variant="ghost" size="sm" className="ms-auto shrink-0 text-muted-foreground" onClick={hide}>
          <X aria-hidden />
          <span className="@max-[30rem]/start:sr-only">{t("hide")}</span>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-inset self-start from-primary/20 to-primary/[0.06] ring-primary/20 text-[var(--primary-700,var(--primary))] dark:text-primary @max-[30rem]/start:hidden">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-sm font-semibold">{t(`${CURRENT}.title`)}</p>
          <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{t(`${CURRENT}.body`, { ip: ip ?? "—" })}</p>
        </div>
        {CURRENT === "app" && canCreate ? (
          <Button asChild size="sm" className="shrink-0">
            <Link href="/applications/create" prefetch={false}>
              <Plus /> {tApplications("create")}
            </Link>
          </Button>
        ) : CURRENT === "https" && sslHref && canCreate ? (
          <Button asChild size="sm" className="shrink-0">
            <Link href={sslHref} prefetch={false}>
              <Lock /> {tSsl("issue")}
            </Link>
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

const MARK = "flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold";

function Mark({ done, current, number }) {
  if (done)
    return (
      <span className={cn(MARK, "bg-success/15 text-success")}>
        <Check className="size-3" aria-hidden />
      </span>
    );
  return <span className={cn(MARK, current ? "bg-primary text-primary-foreground" : "border text-muted-foreground")}>{number}</span>;
}
