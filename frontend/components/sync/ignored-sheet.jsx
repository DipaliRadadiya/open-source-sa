import { useState } from "react";
import { EyeOff, Loader2, Undo2 } from "lucide-react";
import { EmptyState } from "@/components/data-table/empty-state";
import { useTranslations } from "next-intl";
import { ignoreKey } from "@/lib/server/sync-selection";
import { Button } from "@/components/ui/button";
import { FormModal } from "@/components/ui/form-modal";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SyncItemName, syncItemLines } from "@/components/sync/sync-results";

// The dismissed list, in a popup as on Central (Krishna, 17 Dec: a side panel for a short list).
export function IgnoredSheet({ ignores, canManage, pendingKeys = [], onUnignore }) {
  const t = useTranslations("sync");
  const tNames = useTranslations("sync.results.names");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <EyeOff className="size-4" aria-hidden />
        {t("ignored.trigger", { count: ignores.length })}
      </Button>
      <FormModal open={open} onOpenChange={setOpen} icon={EyeOff} title={t("ignored.title")} description={t("ignored.description")}>
        {ignores.length === 0 ? (
          <EmptyState compact icon={EyeOff} badge={null} title={t("ignored.empty")} />
        ) : (
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">
            {ignores.map((ignore) => {
              const pending = pendingKeys.includes(ignoreKey(ignore));
              return (
                <li key={ignore.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <SyncItemName item={ignore} />
                    <p className="text-xs text-muted-foreground">{t(`types.${ignore.resource_type}`)}</p>
                    {ignore.note ? <p className="mt-0.5 text-xs text-muted-foreground">{ignore.note}</p> : null}
                  </div>
                  {canManage ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0"
                          aria-busy={pending || undefined}
                          aria-label={t("ignored.restore", { name: syncItemLines(ignore, tNames)?.[0] ?? ignore.resource_key })}
                          onClick={() => !pending && onUnignore(ignore)}
                        >
                          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{pending ? t("results.working") : t("results.restoreShort")}</TooltipContent>
                    </Tooltip>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </FormModal>
    </>
  );
}
