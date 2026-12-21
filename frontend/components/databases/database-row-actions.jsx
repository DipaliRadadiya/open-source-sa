import Link from "@/components/ui/app-link";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { ROW_ICON, ROW_TEXT, RowAction } from "@/components/data-table/row-actions";
import { useTranslations } from "next-intl";
import { ChevronRight, MoreHorizontal, Trash2, LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { PhpmyadminButton } from "@/components/databases/phpmyadmin-button";
import { AdminerButton } from "@/components/databases/adminer-button";
import { phpmyadminState, userCount } from "@/lib/databases/phpmyadmin-state";
import { adminerState } from "@/lib/databases/adminer-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const TABLE_ROW = "flex items-center justify-end gap-2";

export function DatabaseRowActions({
  database,
  onDelete,
  canManage,
  phpmyadminSites = null,
  adminerSites = null,
  installable = {},
  toolsPending = {},
  onMenuOpen,
  showManage = true,
  menu = false,
  className = TABLE_ROW,
}) {
  const t = useTranslations("databases");
  const openingDialog = useRef(false);
  const stateArgs = { engine: database.engine, driver: database.driver, users: userCount(database) };
  const hasClientActions =
    phpmyadminState({ ...stateArgs, installed: toolsPending.phpmyadmin || (phpmyadminSites === null ? null : phpmyadminSites.length > 0), installable: installable.phpmyadmin ?? null }) !== "hidden" ||
    adminerState({ ...stateArgs, installed: toolsPending.adminer || (adminerSites === null ? null : adminerSites.length > 0), installable: installable.adminer ?? null }) !== "hidden";

  const clients = (
    <>
      <PhpmyadminButton database={database} canManage={canManage} sites={phpmyadminSites} installable={installable.phpmyadmin ?? null} pending={toolsPending.phpmyadmin} compact menuItem={menu} />
      <AdminerButton database={database} canManage={canManage} sites={adminerSites} installable={installable.adminer ?? null} pending={toolsPending.adminer} compact menuItem={menu} />
    </>
  );

  return (
    <div className={className}>
      {showManage ? (
        <Button asChild variant="ghost" className={ROW_TEXT}>
          <Link href={`/databases/${database.id}`} prefetch={false}>
            {t("manage")}
            <ChevronRight className="size-3.5" />
          </Link>
        </Button>
      ) : null}

      {/* View-only roles can open a database even when the management menu is hidden. */}
      {menu ? (
        <RowAction icon={LayoutDashboard} href={`/databases/${database.id}`} label={t("created.open")} />
      ) : null}

      {menu ? (
        canManage && (hasClientActions || onDelete) ? (
          <DropdownMenu onOpenChange={(open) => { if (open && hasClientActions) onMenuOpen?.(); }}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className={cn(ROW_ICON, "shrink-0")} aria-label={`${t("actions")}: ${database.name}`}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => {
                if (!openingDialog.current) return;
                openingDialog.current = false;
                event.preventDefault();
              }}
            >
              <DropdownMenuItem asChild>
                <Link href={`/databases/${database.id}`} prefetch={false}>
                  <LayoutDashboard className="size-4" />
                  {t("created.open")}
                </Link>
              </DropdownMenuItem>
              {hasClientActions ? <DropdownMenuSeparator /> : null}
              {clients}
              {onDelete ? (
                <>
                  {hasClientActions ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => {
                      openingDialog.current = true;
                      onDelete(database);
                    }}
                  >
                    <Trash2 className="size-4" />
                    {t("delete.action")}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      ) : clients}

      {!menu && canManage && onDelete ? (
        <IconTooltip label={t("delete.action")}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("delete.forName", { name: database.name })}
            className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onDelete(database)}
          >
            <Trash2 className="size-4" />
          </Button>
        </IconTooltip>
      ) : null}
    </div>
  );
}
