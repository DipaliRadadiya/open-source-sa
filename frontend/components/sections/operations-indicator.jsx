import { useCallback, useEffect, useRef, useState } from "react";
import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArchiveRestore,
  ArrowUpCircle,
  CheckCircle2,
  Copy,
  Cpu,
  DatabaseBackup,
  Download,
  FlaskConical,
  ListChecks,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Upload,
  XCircle,
  Clock,
  Container,
  PackagePlus,
} from "lucide-react";
import { apiStampUtc, listOperations } from "@/lib/api/operations";
import { isActive, operationsResponseSchema } from "@/lib/schemas/operation";
import { operationHref } from "@/lib/operations/href";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { jobLabel, queueText } from "@/lib/operations/queue-line";

const POLL_MS = 5000;
const CLOCK_MARGIN_MS = 15000;

const ICONS = {
  backup: DatabaseBackup,
  restore: ArchiveRestore,
  clone: Copy,
  staging: FlaskConical,
  deployment: Rocket,
  application_install: PackagePlus,
  container_redeploy: Container,
  database_export: Download,
  database_import: Upload,
  runtime_install: Cpu,
  sync: RefreshCw,
  security_update: ShieldCheck,
  panel_update: ArrowUpCircle,
};

export function OperationsIndicator({ canOpenApplications = false }) {
  const t = useTranslations("operations");
  const [active, setActive] = useState([]);
  const [all, setAll] = useState(null);
  const [open, setOpen] = useState(false);
  const known = useRef(null);
  const announced = useRef(new Set());
  const lastPoll = useRef(null);
  const pollingActive = useRef(false);
  const historyRequest = useRef(null);

  const label = useCallback((operation) => jobLabel(t, operation), [t]);

  const fetchList = useCallback(async (onlyActive, finishedAfter = null) => {
    const { data } = await listOperations({ active: onlyActive, finishedAfter });
    const parsed = operationsResponseSchema.safeParse(data);
    return parsed.success ? parsed.data.operations : null;
  }, []);

  const fetchHistory = useCallback(() => {
    historyRequest.current ??= fetchList(false).finally(() => {
      historyRequest.current = null;
    });
    return historyRequest.current;
  }, [fetchList]);

  const say = useCallback(
    (operation) => {
      const key = `${operation.kind}:${operation.id}`;
      if (announced.current.has(key)) return;
      announced.current.add(key);
      const href = operationHref(operation, { canOpenApplications });
      if (href && window.location.pathname === href) return;
      if (operation.state === "failed") toast.error(t("toast.failed", { job: label(operation) }));
      else toast.success(t("toast.done", { job: label(operation) }));
    },
    [label, t, canOpenApplications],
  );

  const announce = useCallback(
    async (gone) => {
      // A menu request started before the job disappeared may still show it as running.
      if (historyRequest.current) await historyRequest.current.catch(() => null);
      const recent = await fetchHistory().catch(() => null);
      if (!recent) return;
      setAll(recent);
      for (const previous of gone) {
        const now = recent.find((row) => row.kind === previous.kind && String(row.id) === String(previous.id));
        if (!now || isActive(now)) continue;
        say(now);
      }
    },
    [fetchHistory, say],
  );

  useEffect(() => {
    let stopped = false;

    async function tick() {
      if (document.hidden || pollingActive.current) return;
      const sentAt = apiStampUtc(new Date(Date.now() - CLOCK_MARGIN_MS));
      const since = lastPoll.current;
      pollingActive.current = true;
      try {
        const rows = await fetchList(true, since);
        if (stopped || !rows) return;
        lastPoll.current = sentAt;
        const running = rows.filter(isActive);
        const finished = rows.filter((row) => !isActive(row));
        const key = (row) => `${row.kind}:${row.id}`;
        if (known.current) {
          finished.forEach(say);
          const ids = new Set([...running, ...finished].map(key));
          const gone = known.current.filter((row) => !ids.has(key(row)));
          if (gone.length) announce(gone);
        } else {
          finished.forEach((row) => announced.current.add(key(row)));
        }
        known.current = running;
        setActive(running);
      } catch (error) {
        if (since && error?.response?.status === 422) lastPoll.current = null;
      } finally {
        pollingActive.current = false;
      }
    }

    tick();
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [fetchList, announce, say]);

  useEffect(() => {
    if (!open) return undefined;
    let stopped = false;
    const load = () =>
      fetchHistory()
        .then((rows) => !stopped && rows && setAll(rows))
        .catch(() => !stopped && setAll((current) => current ?? []));
    load();
    const id = setInterval(() => {
      if (!historyRequest.current) load();
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [open, fetchHistory]);

  const running = active.length;
  const rows = all ?? active;
  // Newest-first sorting would reverse the queue.
  const runningRows = rows
    .filter(isActive)
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const rank = (row) => (row.state === "running" ? 0 : 1);
      return rank(a.row) - rank(b.row) || (a.row.queue_position ?? Infinity) - (b.row.queue_position ?? Infinity) || a.index - b.index;
    })
    .map(({ row }) => row);
  const finishedRows = rows.filter((row) => !isActive(row));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            {running > 0 ? (
              <Button variant="neutral" size="sm" className="gap-1.5" aria-label={t("trigger", { count: running })}>
                <Loader2 className="size-4 animate-spin text-primary" />
                <span className="tabular-nums">{running}</span>
                <span className="max-sm:sr-only">{t("running")}</span>
              </Button>
            ) : (
              <Button variant="neutral" size="icon" aria-label={t("title")}>
                <ListChecks className="size-4" />
              </Button>
            )}
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("title")}</TooltipContent>
      </Tooltip>

      <PopoverContent align="end" className="w-[22rem] p-0 sm:w-96">
        <p className="border-b px-4 py-3 text-sm font-semibold">{t("title")}</p>

        <div className="max-h-[60vh] overflow-y-auto">
          {all === null && running === 0 ? (
            <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("loading")}
            </p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            <>
              {runningRows.length > 0 ? (
                <Group title={t("groups.running")}>
                  {runningRows.map((row) => (
                    <Row key={`${row.kind}:${row.id}`} operation={row} label={label(row)} href={operationHref(row, { canOpenApplications })} onNavigate={() => setOpen(false)} />
                  ))}
                </Group>
              ) : null}
              {finishedRows.length > 0 ? (
                <Group title={t("groups.finished")}>
                  {finishedRows.map((row) => (
                    <Row key={`${row.kind}:${row.id}`} operation={row} label={label(row)} href={operationHref(row, { canOpenApplications })} onNavigate={() => setOpen(false)} />
                  ))}
                </Group>
              ) : null}
            </>
          )}
        </div>

      </PopoverContent>
    </Popover>
  );
}

function Group({ title, children }) {
  return (
    <div className="py-1">
      <p className="px-4 pt-2 pb-1 text-xs font-medium text-muted-foreground">{title}</p>
      <ul>{children}</ul>
    </div>
  );
}

function Row({ operation, label, href, onNavigate }) {
  const t = useTranslations("operations");
  const Icon = ICONS[operation.kind] ?? Clock;
  const failed = operation.state === "failed";
  const waiting = operation.state === "waiting";
  const queue = waiting ? queueText(t, operation) : null;
  const status =
    waiting
      ? [t("state.waiting"), queue.place].filter(Boolean).join(" · ")
      : operation.state === "running"
        ? t("state.running")
        : failed
          ? t("state.failed", { time: operation.finished_at_human ?? "" })
          : t("state.done", { time: operation.finished_at_human ?? "" });
  const StateIcon = waiting ? Clock : isActive(operation) ? Loader2 : failed ? XCircle : CheckCircle2;

  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
        <Icon className="size-4 text-muted-foreground" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{label}</span>
        <span
          className={cn(
            "mt-0.5 flex items-center gap-1 text-xs",
            failed ? "text-destructive" : isActive(operation) && !waiting ? "text-primary" : "text-muted-foreground",
          )}
        >
          <StateIcon className={cn("size-3 shrink-0", isActive(operation) && !waiting && "animate-spin")} />
          {status}
        </span>
        {queue?.behind ? <span className="mt-0.5 block text-xs text-muted-foreground">{queue.behind}</span> : null}
      </span>
    </>
  );

  return (
    <li>
      {href ? (
        <Link href={href} prefetch={false} onClick={onNavigate} className="flex items-center gap-3 px-4 py-2 transition-colors hover:bg-muted/50">
          {body}
        </Link>
      ) : (
        <div className="flex items-center gap-3 px-4 py-2">{body}</div>
      )}
    </li>
  );
}
