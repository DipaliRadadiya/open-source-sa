"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@/components/ui/app-link";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Copy, KeyRound, MoreHorizontal, Plus, Trash2, UserPlus } from "lucide-react";
import { groupSshKeys, shortFingerprint } from "@/lib/schemas/ssh-key";
import { keyType } from "@/lib/system-users/key-type";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";
import { CopyButton } from "@/components/ui/copy-button";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { TruncatedText } from "@/components/ui/truncated-text";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { AddSshKeyDialog } from "@/components/ssh/add-ssh-key-dialog";
import { RemoveSshKeyDialog } from "@/components/ssh/remove-ssh-key-dialog";

// How many names a chip list shows before "+N".
const SHOWN = 2;
const ALL = "all";

// Every key on the server, one row per key with the users that have it. Keys are added, given to
// more users and removed only here; System Users links in with ?user=<id> (that user's keys) and
// &add=1 (Add a key with them ticked). The SSH login switch stays on System Users.
export function SshManagement({ keyRows, keysRead, users, usersRead, userFilter = null, openAdd = false, canManage, canOpenFirewall, login }) {
  const t = useTranslations("ssh");
  const keys = useMemo(() => groupSshKeys(keyRows), [keyRows]);
  const known = users.some((u) => u.id === userFilter);
  const [filter, setFilter] = useState(known ? userFilter : null);
  // { kind: "add" | "remove", key }; key null = a new key.
  const [dialog, setDialog] = useState(() => (openAdd && canManage && users.length ? { kind: "add", key: null } : null));

  // The URL follows the picker (shareable, survives a reload) without refetching the page; the
  // one-off add=1 is dropped once used.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (filter) url.searchParams.set("user", String(filter));
    else url.searchParams.delete("user");
    url.searchParams.delete("add");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [filter]);

  const filteredUser = users.find((u) => u.id === filter) ?? null;
  const shown = filter ? keys.filter((key) => key.users.some((owner) => owner.id === filter)) : keys;
  const loginOff = (id) => users.find((u) => u.id === id)?.ssh_access === false;
  const addReason = !usersRead.failed && users.length === 0 ? t("needUser") : null;

  const addButton = canManage ? (
    <ReasonTooltip reason={addReason}>
      <Button disabled={Boolean(addReason)} onClick={() => setDialog({ kind: "add", key: null })}>
        <Plus className="size-4" />
        {t("addKey")}
      </Button>
    </ReasonTooltip>
  ) : null;

  const picker =
    users.length > 1 || filter ? (
      <Select value={filter ? String(filter) : ALL} onValueChange={(value) => setFilter(value === ALL ? null : Number(value))}>
        <SelectTrigger className="w-full sm:w-56" aria-label={t("filter.label")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t("filter.all")}</SelectItem>
          {users.map((user) => (
            <SelectItem key={user.id} value={String(user.id)} className="font-mono">
              {user.username}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <span />
    );

  const toolbar = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {picker}
      {addButton}
    </div>
  );

  const meta = {
    canManage,
    users,
    loginOff,
    onAddTo: (key) => setDialog({ kind: "add", key }),
    onRemove: (key) => setDialog({ kind: "remove", key }),
  };

  return (
    <div className="space-y-4">
      {filteredUser && filteredUser.ssh_access === false ? (
        <Caution
          size="md"
          action={
            <Button asChild size="sm" variant="outline" className="h-8">
              <Link href={`/system-users?search=${encodeURIComponent(filteredUser.username)}`} prefetch={false}>
                {t("openSystemUsers")}
              </Link>
            </Button>
          }
        >
          <p>{t("loginOffFor", { user: filteredUser.username })}</p>
        </Caution>
      ) : null}

      {keysRead.failed ? (
        <LoadFailed
          description={t("keysLoadFailed")}
          status={keysRead.status}
          failure={keysRead.failure}
          message={keysRead.message}
          debug={keysRead.debug}
        />
      ) : keys.length === 0 ? (
        <EmptyState icon={KeyRound} title={t("empty.title")} description={t("empty.description")} action={addButton} />
      ) : (
        <ListCard from="c900" toolbar={toolbar}>
          {shown.length === 0 ? (
            <div className="p-4">
              <EmptyState
                compact
                icon={KeyRound}
                badge={null}
                title={t("emptyFor.title", { user: filteredUser?.username ?? "" })}
                description={t("empty.description")}
              />
            </div>
          ) : (
            <>
              <div className="@min-[900px]/page:hidden">
                <CardList>
                  {shown.map((key) => (
                    <KeyCard key={key.fingerprint} sshKey={key} meta={meta} />
                  ))}
                </CardList>
              </div>
              <div className="hidden @min-[900px]/page:block">
                <DataTable
                  bare
                  roomy
                  columns={keyColumns(t)}
                  data={shown.map((key) => ({ ...key, id: key.fingerprint }))}
                  meta={meta}
                  emptyMessage={t("empty.title")}
                />
              </div>
            </>
          )}
        </ListCard>
      )}

      {canManage ? (
        <>
          {dialog?.kind === "add" ? (
            <AddSshKeyDialog
              open
              sshKey={dialog.key}
              users={users}
              defaultUserIds={!dialog.key && filter ? [filter] : []}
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
    </div>
  );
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
      cell: ({ row, table }) => <UserChips sshKey={row.original} loginOff={table.options.meta.loginOff} />,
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
        <TooltipContent className="max-w-[calc(100vw-1rem)] font-mono break-all">{value}</TooltipContent>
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

// A user whose SSH login is off can't use the key: their chip is dimmed, says why on hover and
// leads to System Users, where the switch is.
function UserChips({ sshKey, loginOff }) {
  const t = useTranslations("ssh");
  return (
    <ChipList
      items={sshKey.users.map((owner) => ({
        id: owner.id,
        label: owner.username,
        off: loginOff(owner.id),
        offHint: t("loginOff", { user: owner.username }),
      }))}
      label={t("usersOf", { name: sshKey.name })}
    />
  );
}

// A few names as chips, the rest behind "+N" (a pop-over with all of them), so a row stays one line.
function ChipList({ items, label }) {
  const t = useTranslations("ssh");
  const chip = (item) =>
    item.off ? (
      <Tooltip key={item.id}>
        <TooltipTrigger asChild>
          <Link
            href={`/system-users?search=${encodeURIComponent(item.label)}`}
            prefetch={false}
            aria-label={item.offHint}
            className="inline-flex max-w-40 items-center gap-1 rounded-md border border-dashed px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:text-foreground"
          >
            <span className="truncate">{item.label}</span>
          </Link>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{item.offHint}</TooltipContent>
      </Tooltip>
    ) : (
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
            <UserChips sshKey={sshKey} loginOff={meta.loginOff} />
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
