import { useRef, useState } from "react";
import { MoreHorizontal, KeyRound, Trash2 } from "lucide-react";
import { ROW_ICON } from "@/components/data-table/row-actions";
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
import { SystemUserPasswordDialog } from "@/components/system-users/system-user-password-dialog";
import { DeleteSystemUserDialog } from "@/components/system-users/delete-system-user-dialog";
import { DENIED } from "@/components/ui/reason-tooltip";

export function SystemUserRowActions({
  user,
  canManage = true,
  prevPage = null,
  sshPasswordOff = false,
  canOpenSecurity = false,
}) {
  const t = useTranslations("systemUsers");
  const [pwOpen, setPwOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const openingDialog = useRef(false);
  const open = (setter) => () => {
    openingDialog.current = true;
    setter(true);
  };
  const ownsApps = (user.applications?.length ?? 0) > 0;
  // Every item needs manage, so viewers get no menu at all.
  if (!canManage) return null;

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
          className="w-44"
          onCloseAutoFocus={(e) => {
            if (!openingDialog.current) return;
            openingDialog.current = false;
            e.preventDefault();
          }}
        >
          <MenuItemHint hint={canManage ? null : DENIED}>
            <DropdownMenuItem disabled={!canManage} onSelect={open(setPwOpen)}>
              <KeyRound className="size-4" />
              {t("password.open")}
            </DropdownMenuItem>
          </MenuItemHint>
          {canManage ? <DropdownMenuSeparator /> : null}
          <MenuItemHint
            hint={!canManage ? DENIED : ownsApps ? t("actions.deleteAppsHint") : null}
          >
            <DropdownMenuItem
              variant="destructive"
              disabled={!canManage || ownsApps}
              onSelect={open(setDelOpen)}
            >
              <Trash2 className="size-4" />
              {t("actions.delete")}
            </DropdownMenuItem>
          </MenuItemHint>
        </DropdownMenuContent>
      </DropdownMenu>

      {canManage ? (
        <SystemUserPasswordDialog
          user={user}
          open={pwOpen}
          onOpenChange={setPwOpen}
          sshPasswordOff={sshPasswordOff}
          canOpenSecurity={canOpenSecurity}
        />
      ) : null}
      {canManage ? (
        <DeleteSystemUserDialog user={user} open={delOpen} onOpenChange={setDelOpen} prevPage={prevPage} />
      ) : null}
    </div>
  );
}
