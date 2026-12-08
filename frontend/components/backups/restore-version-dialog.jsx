import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { History } from "lucide-react";
import { cn } from "@/lib/utils";
import { apiMessage } from "@/lib/api/error-message";
import { parseApiWallClock } from "@/lib/format/api-date";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Caution } from "@/components/ui/caution";
import { HoverHint } from "@/components/ui/hover-hint";
import { SafetyCopySwitch } from "@/components/backups/safety-copy-switch";

// Pick one saved copy (.env backup, file version) and put it back.
// `restore` gets { backup, restart, safetyCopy } and returns the API answer for onRestored.
export function RestoreVersionDialog({
  namespace,
  backups = [],
  open,
  onOpenChange,
  restore,
  onRestored,
  safetyCopyId,
  nameOnHover = false,
  restartOption = false,
  // Ticked when not restarting would leave the old values running (a container keeps them until recreated).
  restartByDefault = false,
  // How many copies are kept: said under the list, so nobody looks for an older one that is gone.
  keptCount = null,
}) {
  const tx = useTranslations(namespace);
  const tc = useTranslations("common");
  const format = useFormatter();
  const [selected, setSelected] = useState(null);
  const [restart, setRestart] = useState(restartByDefault);
  const [safetyCopy, setSafetyCopy] = useState(true);
  const [busy, setBusy] = useState(false);

  function handleOpenChange(next) {
    if (busy) return;
    if (!next) {
      setSelected(null);
      setRestart(restartByDefault);
      setSafetyCopy(true);
    }
    onOpenChange?.(next);
  }

  async function onRestore() {
    if (!selected) return;
    setBusy(true);
    try {
      const data = await restore({ backup: selected, restart, safetyCopy });
      toast.success(tx("restore.done"));
      onRestored?.(data);
      handleOpenChange(false);
    } catch (error) {
      toast.error(apiMessage(error, tx("restore.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={handleOpenChange}
      icon={History}
      title={tx("restore.title")}
      description={safetyCopy ? tx("restore.subtitle") : tx("restore.subtitleNoCopy")}
      cancelLabel={tx("cancel")}
      confirmLabel={tx("restore.action")}
      confirmDisabled={!selected}
      pending={busy}
      onConfirm={onRestore}
      className="sm:!max-w-lg"
    >
      <div className="space-y-1.5">
      {/* No negative bottom margin: it would cancel the gap above the note below. */}
      <div
        role="radiogroup"
        aria-label={tx("restore.title")}
        className="-mx-1 -mt-1 max-h-[min(20rem,45dvh)] space-y-2 overflow-y-auto p-1"
      >
        {backups.map((backup) => {
          const active = selected === backup.name;
          const when = parseApiWallClock(backup.created_at);
          const date = when
            ? format.dateTime(when, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" })
            : null;
          return (
            <button
              key={backup.name}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setSelected(backup.name)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                active ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:border-input hover:bg-muted/40",
              )}
            >
              {/* Drawn like the panel's radio (ChoiceField), so the rows read as a choice. */}
              <span
                aria-hidden
                className={cn(
                  "relative flex size-4 shrink-0 rounded-full border",
                  active ? "border-primary bg-primary" : "border-input dark:bg-input/30",
                )}
              >
                {active ? (
                  <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground" />
                ) : null}
              </span>
              {nameOnHover ? (
                <HoverHint content={backup.name}>
                  <span className={cn("min-w-0 text-sm", active && "font-medium")}>{date ?? backup.name}</span>
                </HoverHint>
              ) : (
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{date ?? backup.created_at ?? backup.name}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{backup.name}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {keptCount ? <p className="text-xs text-muted-foreground">{tc("keptCopies", { count: keptCount })}</p> : null}
      </div>

      <SafetyCopySwitch
        id={safetyCopyId}
        checked={safetyCopy}
        onCheckedChange={setSafetyCopy}
        disabled={busy}
        label={tc("keepFileCopy")}
      />
      {!safetyCopy ? (
        <Caution tone="destructive" size="md">
          <p>{tc("keepFileCopyOff")}</p>
        </Caution>
      ) : null}

      {restartOption ? (
        <div className="flex items-start gap-2.5 rounded-lg border p-3">
          <Checkbox
            id="restore-restart"
            checked={restart}
            onCheckedChange={(v) => setRestart(v === true)}
            className="mt-0.5"
          />
          <Label htmlFor="restore-restart" className="text-sm font-normal leading-relaxed" hint={tx("restore.restartHint")}>
            {tx("restore.restart")}
          </Label>
        </div>
      ) : null}
    </ConfirmDialog>
  );
}
