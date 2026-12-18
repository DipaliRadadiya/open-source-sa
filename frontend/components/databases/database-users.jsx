"use client";

import { useState } from "react";
import { ROW_ICON } from "@/components/data-table/row-actions";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, KeyRound, MoreHorizontal, Pencil, Plus, Trash2, Users } from "lucide-react";
import { EmptyState } from "@/components/data-table/empty-state";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { CardIcon } from "@/components/ui/card-icon";
import { DataTable } from "@/components/ui/data-table";
import { HoverHint } from "@/components/ui/hover-hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AddUserDialog } from "@/components/databases/add-user-dialog";
import { EditUserDialog } from "@/components/databases/edit-user-dialog";
import { UserPasswordDialog } from "@/components/databases/user-password-dialog";
import { DeleteUserDialog } from "@/components/databases/delete-user-dialog";
import { MenuItemHint } from "@/components/data-table/menu-item-hint";

const PANEL_PREFIX = "panel_";

export const ACCESS_TONE = {
  localhost: "success",
  remote: "warning",
  anywhere: "destructive",
};

// One database's users, laid out as on Central: a table on screens from 1024px
// (username, where it may connect from, password, host and port, created, ⋯) and one card per user
// below it. The password is never on screen: dots with Copy beside them, and only for a role that
// may manage databases (the API sends it to no one else). Without manage there is no Add user, no
// Password column and no ⋯ menu: hidden, not greyed (23 Nov rule).
export function DatabaseUsers({ database, canManage, remoteUsers = true }) {
  const t = useTranslations("databases.users");
  const tCreate = useTranslations("databases.create");
  const tCred = useTranslations("databases.credentials");
  const tCol = useTranslations("databases.columns");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [changing, setChanging] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const users = database?.users ?? [];

  const addButton = canManage ? (
    <Button onClick={() => setAdding(true)}>
      <Plus className="size-4" />
      {t("add")}
    </Button>
  ) : null;

  const menu = (user) =>
    canManage ? (
      <UserMenu
        user={user}
        onEdit={() => setEditing(user)}
        onPassword={() => setChanging(user)}
        onDelete={() => setDeleting(user)}
      />
    ) : null;

  const columns = [
    {
      id: "username",
      header: tCred("username"),
      meta: { className: "w-[28%]" },
      cell: ({ row }) => <UserName user={row.original} />,
    },
    { id: "access", header: tCreate("access"), cell: ({ row }) => <Access user={row.original} /> },
    ...(canManage ? [{ id: "password", header: tCred("password"), cell: ({ row }) => <Password user={row.original} /> }] : []),
    { id: "host", header: t("hostPort"), cell: ({ row }) => <HostPort user={row.original} /> },
    { id: "created", header: tCol("created"), cell: ({ row }) => <Created user={row.original} /> },
    ...(canManage
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">{t("actions")}</span>,
            meta: { className: "w-12 text-right" },
            cell: ({ row }) => menu(row.original),
          },
        ]
      : []),
  ];

  return (
    <>
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
          <div className="flex min-w-40 flex-1 items-center gap-3">
            <CardIcon icon={Users} />
            <h2 className="text-[15px] font-semibold tracking-tight">{t("title")}</h2>
          </div>
          {users.length > 0 ? addButton : null}
        </div>

        <CardContent className="p-0">
          {users.length === 0 ? (
            <div className="p-5">
              <EmptyState
                compact
                icon={Users}
                title={t("empty.title")}
                description={t("empty.description")}
                action={addButton}
              />
            </div>
          ) : (
            <>
              <div className="hidden lg:block [&_table]:min-w-[54rem]">
                <DataTable bare roomy columns={columns} data={users} rowId={(user) => String(user.id)} />
              </div>
              <CardList className="p-4 sm:grid-cols-1 lg:hidden">
                {users.map((user) => (
                  <CardListItem key={user.id}>
                    <div className="flex items-start justify-between gap-3">
                      <UserName user={user} />
                      {canManage ? <span className="-my-1 -me-2 shrink-0">{menu(user)}</span> : null}
                    </div>
                    <CardFactCells
                      items={[
                        { key: "access", label: tCreate("access"), children: <Access user={user} /> },
                        canManage ? { key: "password", label: tCred("password"), children: <Password user={user} /> } : null,
                        { key: "host", label: t("hostPort"), children: <HostPort user={user} /> },
                        { key: "created", label: tCol("created"), children: <Created user={user} /> },
                      ]}
                    />
                  </CardListItem>
                ))}
              </CardList>
            </>
          )}
        </CardContent>
      </Card>

      {canManage ? (
        <>
          <AddUserDialog database={database} open={adding} onOpenChange={setAdding} remoteUsers={remoteUsers} />
          {editing ? (
            <EditUserDialog
              database={database}
              user={editing}
              remoteUsers={remoteUsers}
              open
              onOpenChange={(next) => !next && setEditing(null)}
            />
          ) : null}
          {changing ? (
            <UserPasswordDialog database={database} user={changing} open onOpenChange={(next) => !next && setChanging(null)} />
          ) : null}
          {deleting ? (
            <DeleteUserDialog database={database} user={deleting} open onOpenChange={(next) => !next && setDeleting(null)} />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function UserName({ user }) {
  const t = useTranslations("databases.users");
  return (
    // Copy stays beside the name; a long name wraps within its own column.
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 items-start gap-1">
        <span className="min-w-0 pt-0.5 font-mono text-sm font-medium break-all">{user.username}</span>
        <CopyButton value={user.username} label={t("copyUsername")} className="shrink-0" />
      </div>
      {user.username.startsWith(PANEL_PREFIX) ? (
        <Badge variant="outline" className="font-normal">
          {t("panelAccount")}
        </Badge>
      ) : null}
    </div>
  );
}

function Access({ user }) {
  const tAccess = useTranslations("databases.access");
  const access = user.connection_preference ?? "localhost";
  if (access === "remote") {
    return user.host ? <span className="font-mono text-[13px] break-all">{user.host}</span> : <span className="text-muted-foreground">—</span>;
  }
  return (
    <Badge variant={ACCESS_TONE[access] ?? "muted"} className="h-auto max-w-full font-normal whitespace-normal">
      {tAccess(`${access}.label`)}
    </Badge>
  );
}

// Dots and Copy when the reply carries the password; otherwise "Set" or "Not known".
function Password({ user }) {
  const t = useTranslations("databases.users");
  if (user.password) {
    return (
      <span className="inline-flex items-center rounded-md bg-muted ps-2.5 pe-0.5">
        <code aria-hidden className="py-0.5 font-mono text-sm text-muted-foreground">
          {"•".repeat(Math.min(user.password.length, 10))}
        </code>
        <CopyButton value={user.password} label={t("copyPassword")} className="size-7" />
      </span>
    );
  }
  if (user.password_known === false) {
    return (
      <HoverHint content={t("passwordUnknown")}>
        <span className="text-muted-foreground underline decoration-dotted underline-offset-4">{t("passwordNotKnown")}</span>
      </HoverHint>
    );
  }
  return t("passwordSet");
}

function HostPort({ user }) {
  const where = user.connection?.host ? [user.connection.host, user.connection.port].filter(Boolean).join(":") : null;
  return where ? <span className="font-mono text-[13px] break-all">{where}</span> : <span className="text-muted-foreground">—</span>;
}

function Created({ user }) {
  return user.created_at_human ?? <span className="text-muted-foreground">—</span>;
}

function UserMenu({ user, onEdit, onPassword, onDelete }) {
  const t = useTranslations("databases.users");
  const tc = useTranslations("common");
  const isPanel = user.username.startsWith(PANEL_PREFIX);

  async function copyString() {
    try {
      await navigator.clipboard.writeText(user.connection_string);
      toast.success(t("copiedString", { username: user.username }));
    } catch {
      toast.error(tc("copyFailed"));
    }
  }

  return (
    <div className="text-right">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className={ROW_ICON} aria-label={t("actionsFor", { username: user.username })}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-52">
          {user.connection_string ? (
            <DropdownMenuItem onSelect={copyString}>
              <Copy className="size-4" />
              {t("copyConnection")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={onPassword}>
            <KeyRound className="size-4" />
            {t("changePassword")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil className="size-4" />
            {t("edit")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <MenuItemHint hint={isPanel ? t("cannotDeletePanel") : null}>
            <DropdownMenuItem variant="destructive" disabled={isPanel} onSelect={onDelete}>
              <Trash2 className="size-4" />
              {t("delete")}
            </DropdownMenuItem>
          </MenuItemHint>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
