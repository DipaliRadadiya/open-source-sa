import { useRef, useState } from "react";
import Link from "@/components/ui/app-link";
import { ROW_ICON } from "@/components/data-table/row-actions";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MenuItemHint } from "@/components/data-table/menu-item-hint";
import { DeleteRoleDialog } from "@/components/admin/roles/delete-role-dialog";

export function RoleRowActions({ role }) {
  const t = useTranslations("roles");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const openingDialog = useRef(false);
  const isSystem = role.is_system;

  return (
    <div className="text-right">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={ROW_ICON}>
            <MoreHorizontal className="size-4" />
            <span className="sr-only">{t("actions.label")}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-40"
          onCloseAutoFocus={(e) => {
            if (!openingDialog.current) return;
            openingDialog.current = false;
            e.preventDefault();
          }}
        >
          {isSystem ? (
            <MenuItemHint hint={t("actions.systemHint")}>
              <DropdownMenuItem disabled>
                <Pencil className="size-4" />
                {t("actions.edit")}
              </DropdownMenuItem>
            </MenuItemHint>
          ) : (
            <DropdownMenuItem asChild>
              <Link href={`/admin/roles/${role.id}`}>
                <Pencil className="size-4" />
                {t("actions.edit")}
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <MenuItemHint hint={isSystem ? t("actions.systemHint") : null}>
            <DropdownMenuItem
              variant="destructive"
              disabled={isSystem}
              onSelect={() => {
                openingDialog.current = true;
                setDeleteOpen(true);
              }}
            >
              <Trash2 className="size-4" />
              {t("actions.delete")}
            </DropdownMenuItem>
          </MenuItemHint>
        </DropdownMenuContent>
      </DropdownMenu>

      {!isSystem && (
        <DeleteRoleDialog role={role} open={deleteOpen} onOpenChange={setDeleteOpen} />
      )}
    </div>
  );
}
