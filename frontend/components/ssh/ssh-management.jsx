"use client";

import { useMemo, useState } from "react";
import Link from "@/components/ui/app-link";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Copy, KeyRound, MoreHorizontal, Plus, Terminal, Trash2, UserPlus, Users } from "lucide-react";
import { groupSshKeys, shortFingerprint } from "@/lib/schemas/ssh-key";
import { keyType } from "@/lib/system-users/key-type";
import { useRefresh } from "@/hooks/use-refresh";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";
import { CopyButton } from "@/components/ui/copy-button";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { TruncatedText } from "@/components/ui/truncated-text";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DataTable } from "@/components/ui/data-table";
import { ListCard } from "@/components/data-table/list-card";
import { CardList, CardListItem } from "@/components/data-table/card-list";
import { EmptyState } from "@/components/data-table/empty-state";
import { LoadFailed } from "@/components/data-table/load-failed";
import { MenuItemHint } from "@/components/data-table/menu-item-hint";
import { AccessSwitch } from "@/components/system-users/access-switch";
import { SshKeysDialog } from "@/components/system-users/ssh-keys-dialog";
import { AddSshKeyDialog } from "@/components/ssh/add-ssh-key-dialog";
import { RemoveSshKeyDialog } from "@/components/ssh/remove-ssh-key-dialog";

const TRIGGER = "gap-2 px-3 py-1.5";
// How many names a chip list shows before "+N".
const SHOWN = 2;

export function SshManagement({
  tab: initialTab = "keys",
  keyRows,
  keysRead,
  users,
  usersTotal,
  usersRead,
  sshEnforced,
  canManage,
  canOpenSecurity,
  canOpenFirewall,
  login,
}) {
  const t = useTranslations("ssh");
  const tu = useTranslations("systemUsers");
  const { refresh } = useRefresh();
  const [tab, setTab] = useState(initialTab);
  // { kind: "add" | "remove", key }; key null = a new key.
  const [dialog, setDialog] = useState(null);
  const [keysUser, setKeysUser] = useState(null);

  const keys = useMemo(() => groupSshKeys(keyRows), [keyRows]);
  const keysOf = (userId) => keys.filter((key) => key.users.some((owner) => owner.id === userId));
  const noUsers = !usersRead.failed && users.length === 0;
  const addReason = noUsers ? t("needUser") : null;

  const addButton = canManage ? (
    <ReasonTooltip reason={addReason}>
      <Button disabled={Boolean(addReason)} onClick={() => setDialog({ kind: "add", key: null })}>
        <Plus className="size-4" />
        {t("addKey")}
      </Button>
    </ReasonTooltip>
  ) : null;

  const meta = {
    canManage,
    users,
    keysOf,
    onAddTo: (key) => setDialog({ kind: "add", key }),
    onRemove: (key) => setDialog({ kind: "remove", key }),
    onOpenKeys: (user) => setKeysUser(user),
    sshEnforced,
  };

  return (
    <>
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ScrollFade className="-mx-1 px-1 pb-1">
            <TabsList className="!h-auto w-fit gap-1 p-1" aria-label={t("title")}>
              <TabsTrigger value="keys" className={TRIGGER}>
                <KeyRound className="size-4" />
                {t("tabs.keys")}
                {keysRead.failed ? null : <Count value={keys.length} />}
              </TabsTrigger>
              <TabsTrigger value="access" className={TRIGGER}>
                <Terminal className="size-4" />
                {t("tabs.access")}
                {usersRead.failed ? null : <Count value={usersTotal ?? users.length} />}
              </TabsTrigger>
            </TabsList>
          </ScrollFade>
          {tab === "keys" && keys.length > 0 ? addButton : null}
        </div>

        <TabsContent value="keys" className="space-y-4">
          {keysRead.failed ? (
            <LoadFailed
              description={t("keysLoadFailed")}
              status={keysRead.status}
              failure={keysRead.failure}
              message={keysRead.message}
              debug={keysRead.debug}
            />
          ) : keys.length === 0 ? (
            <EmptyState
              icon={KeyRound}
              title={t("empty.title")}
              description={t("empty.description")}
              action={addButton}
            />
          ) : (
            <ListCard from="c900">
              <div className="@min-[900px]/page:hidden">
                <CardList>
                  {keys.map((key) => (
                    <KeyCard key={key.fingerprint} sshKey={key} meta={meta} />
                  ))}
                </CardList>
              </div>
              <div className="hidden @min-[900px]/page:block">
                <DataTable
                  bare
                  roomy
                  columns={keyColumns(t)}
                  data={keys.map((key) => ({ ...key, id: key.fingerprint }))}
                  meta={meta}
                  emptyMessage={t("empty.title")}
                />
              </div>
            </ListCard>
          )}
        </TabsContent>

        <TabsContent value="access" className="space-y-4">
          {canManage && sshEnforced === false && users.length ? (
            <Caution
              size="md"
              action={
                canOpenSecurity ? (
                  <Button asChild size="sm" variant="outline" className="h-8">
                    <Link href="/settings/security" prefetch={false}>
                      {tu("sshNotEnforced.action")}
                    </Link>
                  </Button>
                ) : null
              }
            >
              <p>{tu("sshNotEnforced.body")}</p>
            </Caution>
          ) : null}

          {usersRead.failed ? (
            <LoadFailed
              description={tu("loadFailed")}
              status={usersRead.status}
              failure={usersRead.failure}
              message={usersRead.message}
              debug={usersRead.debug}
            />
          ) : users.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t("noUsers.title")}
              description={t("noUsers.description")}
              action={
                <Button asChild variant="outline">
                  <Link href="/system-users" prefetch={false}>
                    {t("noUsers.action")}
                  </Link>
                </Button>
              }
            />
          ) : (
            <ListCard
              from="c900"
              footer={
                usersTotal && usersTotal > users.length ? (
                  <p className="text-sm text-muted-foreground">
                    {t("truncated", { shown: users.length, total: usersTotal })}
                  </p>
                ) : null
              }
            >
              <div className="@min-[900px]/page:hidden">
                <CardList>
                  {users.map((user) => (
                    <AccessCard key={user.id} user={user} meta={meta} />
                  ))}
                </CardList>
              </div>
              <div className="hidden @min-[900px]/page:block">
                <DataTable
                  bare
                  roomy
                  columns={accessColumns(t, tu)}
                  data={users}
                  meta={meta}
                  emptyMessage={t("noUsers.title")}
                />
              </div>
            </ListCard>
          )}
        </TabsContent>
      </Tabs>

      {canManage ? (
        <>
          {dialog?.kind === "add" ? (
            <AddSshKeyDialog
              open
              sshKey={dialog.key}
              users={users}
              canOpenFirewall={canOpenFirewall}
              login={login}
              onOpenChange={(next) => !next && setDialog(null)}
            />
          ) : null}
          <RemoveSshKeyDialog
            sshKey={dialog?.kind === "remove" ? dialog.key : null}
            onOpenChange={(next) => !next && setDialog(null)}
          />
        </>
      ) : null}

      {keysUser ? (
        <SshKeysDialog
          user={keysUser}
          open
          canManage={canManage}
          onOpenChange={(next) => {
            if (next) return;
            setKeysUser(null);
            // A key added or removed there shows in the keys tab too.
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

function Count({ value }) {
  return <span className="font-mono text-xs text-muted-foreground tabular-nums">{value}</span>;
}

function keyColumns(t) {
  return [
    { id: "key", header: t("columns.key"), cell: ({ row }) => <KeyName sshKey={row.original} /> },
    {
      id: "fingerprint",
      header: t("columns.fingerprint"),
      cell: ({ row }) => <Fingerprint value={row.original.fingerprint} />,
    },
    {
      id: "users",
      header: t("columns.users"),
      cell: ({ row }) => <UserChips sshKey={row.original} />,
    },
    { id: "added", header: t("columns.added"), cell: ({ row }) => <Added sshKey={row.original} /> },
    {
      id: "menu",
      header: () => <span className="sr-only">{t("actions.label")}</span>,
      meta: { className: "w-12 text-right" },
      cell: ({ row, table }) => <KeyMenu sshKey={row.original} meta={table.options.meta} />,
    },
  ];
}

function accessColumns(t, tu) {
  return [
    {
      id: "user",
      header: tu("columns.username"),
      cell: ({ row }) => <UserName user={row.original} />,
    },
    {
      id: "ssh",
      header: tu("access.ssh"),
      cell: ({ row, table }) => (
        <AccessSwitch
          user={row.original}
          field="ssh"
          canManage={table.options.meta.canManage}
          sshEnforced={table.options.meta.sshEnforced}
        />
      ),
    },
    {
      id: "keys",
      header: t("columns.keys"),
      cell: ({ row, table }) => <KeyChips keys={table.options.meta.keysOf(row.original.id)} userId={row.original.id} />,
    },
    {
      id: "open",
      header: () => <span className="sr-only">{t("columns.keys")}</span>,
      meta: { className: "text-right" },
      cell: ({ row, table }) => <OpenKeysButton user={row.original} meta={table.options.meta} />,
    },
  ];
}

function KeyName({ sshKey }) {
  const t = useTranslations("systemUsers.sshKeys");
  const known = keyType(sshKey.type);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TruncatedText className="max-w-64 font-medium">{sshKey.name}</TruncatedText>
      {known ? (
        <Badge variant="outline" className="shrink-0 font-normal">
          {known.securityKey ? t("securityKey", { algo: known.algo }) : known.algo}
        </Badge>
      ) : null}
    </div>
  );
}

function Fingerprint({ value }) {
  const t = useTranslations("ssh");
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="truncate font-mono text-xs text-muted-foreground">
            {shortFingerprint(value)}
          </span>
        </TooltipTrigger>
        <TooltipContent className="font-mono">{value}</TooltipContent>
      </Tooltip>
      <CopyButton value={value} label={t("copyFingerprint")} className="size-6" />
    </span>
  );
}

function Added({ sshKey }) {
  if (!sshKey.addedHuman) return <span className="text-sm text-muted-foreground">—</span>;
  if (!sshKey.addedAt) return <span className="text-sm text-muted-foreground">{sshKey.addedHuman}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="text-sm text-muted-foreground">
          {sshKey.addedHuman}
        </span>
      </TooltipTrigger>
      <TooltipContent>{sshKey.addedAt}</TooltipContent>
    </Tooltip>
  );
}

function UserName({ user }) {
  return (
    <div className="min-w-0">
      <p className="max-w-56 truncate font-medium">{user.username}</p>
      {user.home_path ? (
        <p className="max-w-56 truncate font-mono text-xs text-muted-foreground">{user.home_path}</p>
      ) : null}
    </div>
  );
}

function UserChips({ sshKey }) {
  const t = useTranslations("ssh");
  return (
    <ChipList
      items={sshKey.users.map((owner) => ({ id: owner.id, label: owner.username }))}
      label={t("usersOf", { name: sshKey.name })}
    />
  );
}

// Each key under the name it has on this user (one key can carry a different name per user).
function KeyChips({ keys, userId }) {
  const t = useTranslations("ssh");
  if (keys.length === 0) return <span className="text-sm text-muted-foreground">{t("noKeys")}</span>;
  return (
    <ChipList
      items={keys.map((key) => ({
        id: key.fingerprint,
        label: key.users.find((owner) => owner.id === userId)?.keyName ?? key.name,
        title: key.fingerprint,
      }))}
      label={t("columns.keys")}
    />
  );
}

// A few names as chips, the rest behind "+N" (a pop-over with all of them), so a row stays one line.
function ChipList({ items, label }) {
  const t = useTranslations("ssh");
  const chip = (item) => (
    <TruncatedText
      key={item.id}
      as="code"
      tooltip={item.title}
      className="max-w-40 rounded-md border bg-muted px-1.5 py-0.5 font-mono text-xs"
    >
      {item.label}
    </TruncatedText>
  );
  const extra = items.length - SHOWN;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {items.slice(0, SHOWN).map(chip)}
      {extra > 0 ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="shrink-0 rounded-sm px-1 text-xs font-medium whitespace-nowrap text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("more", { count: extra })}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">
              {label} · {items.length}
            </p>
            <div className="flex max-h-60 flex-wrap gap-1 overflow-y-auto">{items.map(chip)}</div>
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  );
}

function KeyMenu({ sshKey, meta }) {
  const t = useTranslations("ssh");
  const { canManage, users, onAddTo, onRemove } = meta;
  const everyone = users.length > 0 && users.every((u) => sshKey.users.some((owner) => owner.id === u.id));
  if (!canManage && !sshKey.publicKey) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(sshKey.publicKey);
      toast.success(t("publicKeyCopied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  return (
    <div className="text-right">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={t("actions.for", { name: sshKey.name })}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onCloseAutoFocus={(e) => e.preventDefault()}>
          {sshKey.publicKey ? (
            <DropdownMenuItem onSelect={copy}>
              <Copy className="size-4" />
              {t("actions.copyPublicKey")}
            </DropdownMenuItem>
          ) : null}
          {canManage ? (
            <>
              <MenuItemHint hint={everyone ? t("actions.everyoneHasIt") : null}>
                <DropdownMenuItem disabled={everyone} onSelect={() => onAddTo(sshKey)}>
                  <UserPlus className="size-4" />
                  {t("actions.addTo")}
                </DropdownMenuItem>
              </MenuItemHint>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => onRemove(sshKey)}>
                <Trash2 className="size-4" />
                {t("actions.remove")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function OpenKeysButton({ user, meta }) {
  const t = useTranslations("ssh");
  const count = meta.keysOf(user.id).length;
  return (
    <Button
      size="sm"
      variant={count === 0 ? "ghost" : "outline"}
      onClick={() => meta.onOpenKeys(user)}
      aria-label={t("keysFor", { username: user.username })}
    >
      <KeyRound className="size-4" />
      {count === 0 && meta.canManage ? t("addKey") : t("keyCount", { count })}
    </Button>
  );
}

function KeyCard({ sshKey, meta }) {
  const t = useTranslations("ssh");
  return (
    <CardListItem>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <KeyName sshKey={sshKey} />
          <Fingerprint value={sshKey.fingerprint} />
        </div>
        <KeyMenu sshKey={sshKey} meta={meta} />
      </div>
      <dl className="grid gap-2 border-t pt-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <dt className="shrink-0 text-xs text-muted-foreground">{t("columns.users")}</dt>
          <dd className="min-w-0">
            <UserChips sshKey={sshKey} />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="shrink-0 text-xs text-muted-foreground">{t("columns.added")}</dt>
          <dd className="min-w-0">
            <Added sshKey={sshKey} />
          </dd>
        </div>
      </dl>
    </CardListItem>
  );
}

function AccessCard({ user, meta }) {
  const t = useTranslations("ssh");
  const tu = useTranslations("systemUsers");
  return (
    <CardListItem>
      <div className="flex items-start justify-between gap-3">
        <UserName user={user} />
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">{tu("access.ssh")}</span>
          <AccessSwitch user={user} field="ssh" canManage={meta.canManage} sshEnforced={meta.sshEnforced} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t pt-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">{t("columns.keys")}</p>
          <KeyChips keys={meta.keysOf(user.id)} userId={user.id} />
        </div>
        <OpenKeysButton user={user} meta={meta} />
      </div>
    </CardListItem>
  );
}
