import { useTranslations } from "next-intl";
import { ChevronDown, Copy, FileArchive, FolderInput, Lock, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DENIED, ReasonTooltip } from "@/components/ui/reason-tooltip";
import { MenuItemHint } from "@/components/data-table/menu-item-hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BULK_PATH_LIMIT } from "@/lib/api/files";
import { dirname } from "@/lib/files/path-helpers";

// One quiet bar: the two everyday actions, the rest under More, and Delete set apart. Every
// button the same weight read as a wall of choices.
export function SelectionBar({ selected, onClear, onAction, canManage }) {
  const t = useTranslations("applications.files");
  if (selected.length === 0) return null;

  const overLimit = selected.length > BULK_PATH_LIMIT;
  // zip runs from the sources' folder, so files from several folders can't be compressed.
  const spansFolders = new Set(selected.map((path) => dirname(path))).size > 1;

  const blocked = !canManage
    ? DENIED
    : overLimit
      ? t("bulk.tooMany", { limit: BULK_PATH_LIMIT, count: selected.length })
      : null;

  const main = [
    { key: "move", icon: FolderInput, reason: blocked },
    { key: "copy", icon: Copy, reason: blocked },
  ];
  const more = [
    {
      key: "compress",
      icon: FileArchive,
      reason: blocked ?? (spansFolders ? t("bulk.oneFolderOnly") : null),
    },
    { key: "permissions", icon: Lock, reason: blocked },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2 rounded-xl border border-primary/25 bg-primary/5 px-2 py-1.5">
      <span className="ps-1.5 text-sm font-medium tabular-nums">
        {t("bulk.selected", { count: selected.length })}
      </span>
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={onClear}>
        <X className="size-3.5" />
        {t("bulk.clear")}
      </Button>

      <div className="ms-auto flex flex-wrap items-center gap-1">
        {main.map(({ key, icon: Icon, reason }) => (
          <ReasonTooltip key={key} reason={reason}>
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(reason)} onClick={() => onAction(key)}>
              <Icon className="size-3.5" />
              {t(`bulk.${key}`)}
            </Button>
          </ReasonTooltip>
        ))}
        {blocked === DENIED ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm">
                {t("bulk.more")}
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {more.map(({ key, icon: Icon, reason }) => (
                <MenuItemHint key={key} hint={reason}>
                  <DropdownMenuItem disabled={Boolean(reason)} onSelect={() => onAction(key)}>
                    <Icon className="size-4" />
                    {t(`bulk.${key}`)}
                  </DropdownMenuItem>
                </MenuItemHint>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
        <ReasonTooltip reason={blocked}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={Boolean(blocked)}
            onClick={() => onAction("delete")}
          >
            <Trash2 className="size-3.5" />
            {t("bulk.delete")}
          </Button>
        </ReasonTooltip>
      </div>
    </div>
  );
}
