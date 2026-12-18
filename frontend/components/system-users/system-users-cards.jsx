import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { AccessSwitch } from "@/components/system-users/access-switch";
import { ShellSelect } from "@/components/system-users/shell-select";
import { PasswordReveal } from "@/components/system-users/password-reveal";
import { CopyButton } from "@/components/ui/copy-button";
import { AppsCell } from "@/components/system-users/apps-cell";
import { KeysLink } from "@/components/system-users/keys-link";
import { SystemUserRowActions } from "@/components/system-users/system-user-row-actions";
import { BulkFailure } from "@/components/system-users/bulk-failure";
import { Checkbox } from "@/components/ui/checkbox";

export function SystemUsersCards({
  users,
  shells = [],
  canManage = false,
  prevPage = null,
  sshEnforced = null,
  sshPasswordOff = false,
  canOpenSecurity = false,
  keyCounts = null,
  selection = null,
  onSelectionChange,
  failures = {},
}) {
  const t = useTranslations("systemUsers");

  return (
    // One per row: name and ⋯ on top, then every setting as a row of the framed fact cells.
    <CardList className="sm:grid-cols-1">
      {users.map((user) => (
        <CardListItem key={user.id}>
          <div className="flex items-start justify-between gap-2">
            {selection ? (
              <Checkbox
                className="mt-0.5"
                checked={Boolean(selection[String(user.id)])}
                onCheckedChange={(value) => onSelectionChange?.({ ...selection, [String(user.id)]: value === true })}
                aria-label={t("bulk.selectRow", { username: user.username })}
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 font-medium break-all">{user.username}</span>
                {!canManage && !(user.password_known ?? user.password) ? (
                  <Badge variant="warning" className="font-normal">
                    {t("noPassword")}
                  </Badge>
                ) : null}
              </div>
              <p className="flex min-w-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{user.home_path}</span>
                <CopyButton value={user.home_path} label={t("detail.copyPath")} className="size-6" />
              </p>
              <BulkFailure failure={failures[user.id]} />
            </div>
            <div className="-me-2 -mt-1 shrink-0">
              <SystemUserRowActions
                user={user}
                canManage={canManage}
                prevPage={prevPage}
                sshPasswordOff={sshPasswordOff}
                canOpenSecurity={canOpenSecurity}
              />
            </div>
          </div>

          <CardFactCells
            items={[
              { key: "shell", label: t("columns.shell"), children: <ShellSelect user={user} shells={shells} canManage={canManage} className="max-w-full" /> },
              canManage
                ? { key: "password", label: t("columns.password"), children: <PasswordReveal password={user.password} className="text-left" /> }
                : null,
              { key: "sudo", label: t("sudo"), children: <AccessSwitch user={user} field="sudo" canManage={canManage} /> },
              { key: "ssh", label: t("ssh"), children: <AccessSwitch user={user} field="ssh" canManage={canManage} sshEnforced={sshEnforced} /> },
              {
                key: "keys",
                label: t("columns.keys"),
                children: <KeysLink user={user} count={keyCounts ? (keyCounts[user.id] ?? 0) : null} canManage={canManage} />,
              },
              { key: "apps", label: t("columns.applications"), children: <AppsCell user={user} /> },
              { key: "created", label: t("columns.created"), children: user.created_at_human ?? "—" },
            ]}
          />
        </CardListItem>
      ))}
    </CardList>
  );
}
