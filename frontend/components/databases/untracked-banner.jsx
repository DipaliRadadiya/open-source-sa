"use client";

import { useState } from "react";
import { useRefresh } from "@/hooks/use-refresh";
import { toast } from "sonner";
import { useFormatter, useTranslations } from "next-intl";
import { Info, PackageSearch } from "lucide-react";
import { adoptDatabases } from "@/lib/api/databases";
import { apiMessage } from "@/lib/api/error-message";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function UntrackedBanner({ untracked = [], unreadable = [], canManage }) {
  return (
    <>
      {untracked.length > 0 ? <AdoptBanner untracked={untracked} canManage={canManage} /> : null}
      {unreadable.length > 0 ? <UnreadableNote engines={unreadable} /> : null}
    </>
  );
}

function UnreadableNote({ engines }) {
  const t = useTranslations("databases");
  const format = useFormatter();
  const names = format.list(engines.map((engine) => t(`engines.${engine}`)), { type: "conjunction" });

  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground">
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>{t("adopt.unreadable", { names })}</span>
    </p>
  );
}

function AdoptBanner({ untracked, canManage }) {
  const t = useTranslations("databases");
  const { refreshAndWait } = useRefresh();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [chosen, setChosen] = useState(() => untracked.map((item) => item.name));

  const allChosen = chosen.length === untracked.length;

  function toggle(name) {
    setChosen((current) =>
      current.includes(name)
        ? current.filter((item) => item !== name)
        : [...current, name],
    );
  }

  async function onConfirm() {
    setPending(true);
    try {
      const byEngine = new Map();
      for (const item of untracked) {
        if (!chosen.includes(item.name)) continue;
        byEngine.set(item.engine, [...(byEngine.get(item.engine) ?? []), item.name]);
      }

      for (const [engine, names] of byEngine) {
        await adoptDatabases(engine, names);
      }

      await refreshAndWait();
      toast.success(t("adopt.done", { count: chosen.length }));
      setOpen(false);
    } catch (error) {
      toast.error(apiMessage(error, t("adopt.failed")));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <PackageSearch className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {t("adopt.title", { count: untracked.length })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("adopt.description")}
            </p>
          </div>
        </div>

        {canManage ? (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => setOpen(true)}
          >
            {t("adopt.action")}
          </Button>
        ) : null}
      </div>

      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        // The dialog sets its own max-width at this breakpoint.
        className="w-full sm:!max-w-lg"
        icon={PackageSearch}
        title={t("adopt.confirmTitle")}
        description={t("adopt.confirmDescription")}
        cancelLabel={t("cancel")}
        confirmLabel={pending ? t("adopt.adopting") : t("adopt.submit")}
        confirmDisabled={chosen.length === 0}
        pending={pending}
        onConfirm={onConfirm}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("adopt.selectedCount", {
                selected: chosen.length,
                total: untracked.length,
              })}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={pending}
              onClick={() =>
                setChosen(allChosen ? [] : untracked.map((item) => item.name))
              }
            >
              {allChosen ? t("adopt.clearAll") : t("adopt.selectAll")}
            </Button>
          </div>

          <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-1">
            {untracked.map((item) => (
              <label
                key={`${item.engine}-${item.name}`}
                className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/50"
              >
                <Checkbox
                  className="shrink-0"
                  checked={chosen.includes(item.name)}
                  disabled={pending}
                  onCheckedChange={() => toggle(item.name)}
                />
                <span className="min-w-0 flex-1 font-mono text-sm break-all">
                  {item.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t(`engines.${item.engine}`)}
                </span>
              </label>
            ))}
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
