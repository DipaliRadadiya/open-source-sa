import { useState } from "react";
import dynamic from "next/dynamic";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Eye, GitCompare, History, Loader2, MoreHorizontal, RotateCcw, Trash2 } from "lucide-react";
import { deleteWebConfigRevision, getWebConfigRevision, restoreWebConfigRevision } from "@/lib/api/web-config";
import { webConfigRevisionResponseSchema } from "@/lib/schemas/web-config";
import { apiMessage } from "@/lib/api/error-message";
import { parseApiWallClock } from "@/lib/format/api-date";
import { useRefresh } from "@/hooks/use-refresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HoverHint } from "@/components/ui/hover-hint";
import { ConfigDiff } from "@/components/applications/web-config/web-config-editor";

const CodeEditor = dynamic(() => import("@/components/applications/files/code-editor").then((m) => m.CodeEditor), { ssr: false });

export function WebConfigHistory({ appId, revisions, liveFiles, canManage }) {
  const t = useTranslations("applications.webConfig.history");
  const format = useFormatter();
  // A date, not "15 hours ago": a list of versions from the same day all read alike otherwise.
  const savedAt = (revision) => {
    const date = parseApiWallClock(revision.created_at);
    return date ? format.dateTime(date, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) : revision.created_at_human;
  };
  const { refreshAndWait } = useRefresh();
  // { mode: "view" | "compare", revision, files | null, failed }
  const [open, setOpen] = useState(null);
  const [tab, setTab] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [pending, setPending] = useState(false);

  async function show(revision, mode) {
    setOpen({ mode, revision, files: null, failed: false });
    setTab(null);
    try {
      const { data } = await getWebConfigRevision(appId, revision.id);
      const parsed = webConfigRevisionResponseSchema.safeParse(data);
      setOpen((current) => current?.revision.id === revision.id
        ? { ...current, files: parsed.success ? (parsed.data.revision.files ?? []) : [], failed: !parsed.success }
        : current);
    } catch {
      setOpen((current) => (current?.revision.id === revision.id ? { ...current, failed: true } : current));
    }
  }

  async function act() {
    const { action, revision } = confirm;
    setPending(true);
    try {
      if (action === "restore") await restoreWebConfigRevision(appId, revision.id);
      else await deleteWebConfigRevision(appId, revision.id);
      toast.success(t(action === "restore" ? "restored" : "deleted"));
      setConfirm(null);
      await refreshAndWait();
    } catch (error) {
      toast.error(apiMessage(error, t(action === "restore" ? "restoreFailed" : "deleteFailed")));
    } finally {
      setPending(false);
    }
  }

  const files = [...(open?.files ?? [])].sort((a, b) => (a.kind === "main" ? 0 : 1) - (b.kind === "main" ? 0 : 1));
  const differs = (file) => liveFiles.find((live) => live.path === file.path)?.contents !== file.contents;
  // A comparison opens on a file that changed, not on one that reads "same".
  const firstTab = (open?.mode === "compare" ? files.find(differs) : null) ?? files[0];
  const activeTab = files.some((file) => file.path === tab) ? tab : firstTab?.path;
  const shown = files.find((file) => file.path === activeTab);
  const live = liveFiles.find((file) => file.path === shown?.path);
  const who = (revision) => revision.user?.name ?? t("system");
  const inUse = revisions.find((revision) => revision.current);
  const sameFiles = (revision) => [...revision.file_names].sort().join() === [...(inUse?.file_names ?? [])].sort().join();
  function restoredFrom(revision) {
    if (!revision.restored_from_id) return null;
    const source = revisions.find((other) => other.id === revision.restored_from_id);
    return source
      ? t("restoredFrom", { version: [source.source_title ?? source.source, savedAt(source)].filter(Boolean).join(" · ") })
      : t("restoredFromGone");
  }

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="border-b px-5 py-4">
        <CardTitle as="h2" icon={History}>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>

      {revisions.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y">
          {revisions.map((revision) => (
            <li key={revision.id} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {revision.source_title ?? revision.source}
                  {revision.current ? <Badge variant="success" className="font-normal">{t("live")}</Badge> : null}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {/* File names only when they differ from the version in use, e.g. one from before SSL. */}
                  {[who(revision), savedAt(revision), sameFiles(revision) ? null : revision.file_names.join(", ")].filter(Boolean).join(" · ")}
                </p>
                {restoredFrom(revision) ? <p className="mt-0.5 text-xs text-muted-foreground">{restoredFrom(revision)}</p> : null}
              </div>
              {/* Wide enough: the actions sit on the row. A phone keeps them in the ⋯ menu. */}
              <div className="hidden shrink-0 items-center gap-1 sm:flex">
                <Button type="button" variant="ghost" size="sm" onClick={() => show(revision, "view")}>
                  <Eye className="size-3.5" />
                  {t("view")}
                </Button>
                {revision.current ? null : (
                  <HoverHint content={t("compare")}>
                    <Button type="button" variant="ghost" size="sm" onClick={() => show(revision, "compare")}>
                      <GitCompare className="size-3.5" />
                      {t("compareShort")}
                    </Button>
                  </HoverHint>
                )}
                {canManage && !revision.current ? (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={() => setConfirm({ action: "restore", revision })}>
                      <RotateCcw className="size-3.5" />
                      {t("restore")}
                    </Button>
                    <HoverHint content={t("delete")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("delete")}
                        onClick={() => setConfirm({ action: "delete", revision })}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </HoverHint>
                  </>
                ) : null}
              </div>
              <div className="sm:hidden">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="icon" aria-label={t("actions")}>
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => show(revision, "view")}>
                      <Eye className="size-4" />
                      {t("view")}
                    </DropdownMenuItem>
                    {revision.current ? null : (
                      <DropdownMenuItem onSelect={() => show(revision, "compare")}>
                        <GitCompare className="size-4" />
                        {t("compare")}
                      </DropdownMenuItem>
                    )}
                    {canManage && !revision.current ? (
                      <>
                        <DropdownMenuItem onSelect={() => setConfirm({ action: "restore", revision })}>
                          <RotateCcw className="size-4" />
                          {t("restore")}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => setConfirm({ action: "delete", revision })}>
                          <Trash2 className="size-4" />
                          {t("delete")}
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={Boolean(open)} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {open?.mode === "compare" ? t("compareTitle") : t("viewTitle", { source: open?.revision.source_title ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {open?.mode === "compare"
                ? t("compareNote")
                : [open ? who(open.revision) : null, open ? savedAt(open.revision) : null].filter(Boolean).join(" · ")}
            </DialogDescription>
          </DialogHeader>
          {files.length > 1 ? (
            <Tabs value={activeTab} onValueChange={setTab}>
              <TabsList className="!h-auto w-fit gap-1 p-1">
                {files.map((file) => (
                  <TabsTrigger key={file.path} value={file.path} className="gap-2 px-3 py-1.5">
                    {file.kind_title ?? file.name}
                    {open?.mode === "compare" && differs(file) ? <span className="size-1.5 rounded-full bg-warning" aria-label={t("changedHere")} /> : null}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          ) : null}
          <div className="h-[60dvh] min-h-60 overflow-hidden rounded-lg border border-console-border bg-console">
            {open?.failed ? (
              <p className="p-4 text-sm text-console-muted">{t("loadFailed")}</p>
            ) : !shown ? (
              <div className="flex h-full items-center justify-center">
                <Loader2 className="size-5 animate-spin text-console-muted" />
              </div>
            ) : open.mode === "compare" ? (
              live && live.contents === shown.contents ? (
                <p className="p-4 text-sm text-console-muted">{t("noChanges")}</p>
              ) : (
                <ConfigDiff key={shown.path} filename={shown.name} original={live?.contents ?? ""} value={shown.contents} />
              )
            ) : (
              <CodeEditor key={shown.path} filename={shown.name} value={shown.contents} readOnly className="h-full" />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(next) => !next && setConfirm(null)}
        icon={confirm?.action === "delete" ? Trash2 : RotateCcw}
        tone={confirm?.action === "delete" ? "destructive" : undefined}
        title={confirm?.action === "delete" ? t("deleteTitle") : t("restoreTitle")}
        description={confirm?.action === "delete" ? t("deleteBody") : t("restoreBody")}
        confirmLabel={confirm?.action === "delete" ? t("deleteConfirm") : t("restoreConfirm")}
        pending={pending}
        onConfirm={act}
      />
    </Card>
  );
}
