import { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCircle2, FileCog, GitCompare, Loader2, RotateCcw, TriangleAlert, Undo2 } from "lucide-react";
import { resetWebConfig, saveWebConfig, testWebConfig } from "@/lib/api/web-config";
import { webConfigResponseSchema, webConfigTestResponseSchema } from "@/lib/schemas/web-config";
import { errorLocations, errorOutput } from "@/lib/web-config/error-lines";
import { apiMessage } from "@/lib/api/error-message";
import { useRefresh } from "@/hooks/use-refresh";
import { useWatchUnsaved } from "@/components/ui/unsaved-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CopyButton } from "@/components/ui/copy-button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { cn } from "@/lib/utils";

const EditorLoading = () => (
  <div className="flex h-full items-center justify-center bg-console">
    <Loader2 className="size-5 animate-spin text-console-muted" />
  </div>
);

const CodeEditor = dynamic(() => import("@/components/applications/files/code-editor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: EditorLoading,
});
// The diff add-on only loads when someone opens a comparison.
export const ConfigDiff = dynamic(() => import("@/components/applications/web-config/config-diff").then((m) => m.ConfigDiff), {
  ssr: false,
  loading: EditorLoading,
});

const draftOf = (files) => Object.fromEntries(files.map((file) => [file.path, file.contents]));

export function WebConfigEditor({ appId, config, canManage }) {
  const t = useTranslations("applications.webConfig");
  const { refreshAndWait } = useRefresh();
  // The site's main file first, then its HTTPS one.
  const files = useMemo(() => [...config.files].sort((a, b) => (a.kind === "main" ? 0 : 1) - (b.kind === "main" ? 0 : 1)), [config.files]);
  const defaults = useMemo(() => draftOf(config.default_files), [config.default_files]);
  const baseline = useMemo(() => draftOf(files), [files]);

  // A new server version (after save, reset or restore) replaces the draft.
  const [base, setBase] = useState(baseline);
  const [draft, setDraft] = useState(baseline);
  if (base !== baseline) {
    setBase(baseline);
    setDraft(baseline);
  }

  const [tab, setTab] = useState(files[0]?.path ?? "");
  const activeTab = files.some((file) => file.path === tab) ? tab : (files[0]?.path ?? "");
  const [comparing, setComparing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  // { ok, output, problems: string[] } from the last Test or refused Save.
  const [result, setResult] = useState(null);
  const views = useRef({});
  const [fullOutput, setFullOutput] = useState(false);

  const changed = files.filter((file) => draft[file.path] !== file.contents);
  const dirty = changed.length > 0;
  useWatchUnsaved(`web-config-${appId}`, dirty);
  const differsFromDefault = files.some((file) => defaults[file.path] !== undefined && defaults[file.path] !== draft[file.path]);
  const busy = testing || saving || resetting;
  const current = files.find((file) => file.path === activeTab);
  const locations = result && !result.ok ? errorLocations([result.output, ...result.problems].join("\n"), files) : [];

  const edited = (path, value) => {
    setDraft((prev) => ({ ...prev, [path]: value }));
    setResult(null);
  };
  const payload = () => files.map((file) => ({ path: file.path, contents: draft[file.path] }));

  function goTo({ path, line }) {
    setComparing(false);
    setTab(path);
    // The tab's editor mounts on the next frame when it was not the open one.
    requestAnimationFrame(() => {
      const view = views.current[path];
      if (!view) return;
      const target = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: target.from, head: target.to }, scrollIntoView: true });
      view.focus();
    });
  }

  async function test() {
    setTesting(true);
    try {
      const { data } = await testWebConfig(appId, payload());
      const parsed = webConfigTestResponseSchema.safeParse(data);
      setResult(parsed.success ? { ok: parsed.data.test.ok, output: parsed.data.test.output ?? "", problems: [] } : null);
    } catch (error) {
      if (error.response?.status === 422) setResult(refusal(error));
      else toast.error(apiMessage(error, t("testFailedRequest")));
    } finally {
      setTesting(false);
    }
  }

  function refusal(error) {
    const errors = error.response?.data?.errors ?? {};
    return { ok: false, output: (errors.test_output ?? []).join("\n"), problems: errors.files ?? [] };
  }

  async function save() {
    setSaving(true);
    try {
      const { data } = await saveWebConfig(appId, payload());
      webConfigResponseSchema.safeParse(data);
      setResult(null);
      toast.success(t("saved"));
      await refreshAndWait();
    } catch (error) {
      if (error.response?.status === 422) setResult(refusal(error));
      // 500: the reload failed and the backend put the previous version back; it stays on screen.
      else if (error.response?.status >= 500) setResult({ ok: false, reloadFailed: true, output: "", problems: [], message: apiMessage(error, null) });
      else toast.error(apiMessage(error, t("saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    setResetting(true);
    try {
      await resetWebConfig(appId);
      setResult(null);
      setComparing(false);
      toast.success(t("resetDone"));
      setResetOpen(false);
      await refreshAndWait();
    } catch (error) {
      toast.error(apiMessage(error, t("resetFailed")));
    } finally {
      setResetting(false);
    }
  }

  return (
    <Card
      className="gap-0 overflow-hidden py-0"
      onKeyDownCapture={(event) => {
        // Ctrl/Cmd+S saves (tested first), as in any editor, instead of the browser's "save page".
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && canManage) {
          event.preventDefault();
          if (dirty && !busy) save();
        }
      }}
    >
      {/* Flex with a basis, not the card grid: on a phone the buttons wrap under the text instead of squeezing it. */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 border-b px-5 py-4">
        <div className="min-w-0 flex-1 basis-72 space-y-1">
          <CardTitle as="h2" icon={FileCog} className="flex flex-wrap items-center gap-2">
            {t("editor.title")}
            <Badge variant={config.mode === "custom" ? "warning" : "muted"} className="font-normal">
              {t(`mode.${config.mode}`)}
            </Badge>
          </CardTitle>
          <CardDescription className="pl-12">{t(config.mode === "custom" ? "editor.descCustom" : "editor.descManaged")}</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {differsFromDefault ? (
            <Button type="button" variant="outline" size="sm" aria-pressed={comparing} onClick={() => setComparing((on) => !on)}>
              <GitCompare className="size-3.5" />
              {comparing ? t("compareOff") : t("compare")}
            </Button>
          ) : null}
          {canManage && config.mode === "custom" ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setResetOpen(true)} disabled={busy}>
              <RotateCcw className="size-3.5" />
              {t("reset")}
            </Button>
          ) : null}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setTab} className="gap-0">
        {files.length > 1 ? (
          <div className="border-b px-5 py-3">
            <ScrollFade className="-mx-1 px-1 pb-1">
              <TabsList className="!h-auto w-fit gap-1 p-1">
                {files.map((file) => (
                  <TabsTrigger key={file.path} value={file.path} className="gap-2 px-3 py-1.5">
                    {file.kind_title ?? file.name}
                    {draft[file.path] !== file.contents ? (
                      <span className="size-1.5 rounded-full bg-warning" aria-label={t("unsavedHere")} />
                    ) : null}
                  </TabsTrigger>
                ))}
              </TabsList>
            </ScrollFade>
          </div>
        ) : null}
      </Tabs>

      <div className="flex h-[30rem] flex-col bg-console">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-console-border px-4 py-1.5">
          <span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere] text-console-muted">
            {comparing ? t("compareNote") : current?.path}
          </span>
          {current && !comparing ? (
            <CopyButton
              value={draft[current.path] ?? ""}
              label={t("copy")}
              className="text-console-muted hover:bg-console-foreground/10 hover:text-console-foreground"
            />
          ) : null}
        </div>
        {/* Every tab stays mounted so its undo history and the line jumps survive switching. */}
        {files.map((file) => (
          <div key={file.path} className={cn("min-h-0 flex-1 overflow-hidden", (file.path !== activeTab || comparing) && "hidden")} aria-label={file.name}>
            <CodeEditor
              filename={file.name}
              value={draft[file.path] ?? ""}
              readOnly={!canManage || busy}
              onChange={(value) => edited(file.path, value)}
              onCreateEditor={(view) => {
                views.current[file.path] = view;
              }}
              className="h-full"
            />
          </div>
        ))}
        {comparing && current ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            <ConfigDiff key={current.path} filename={current.name} original={defaults[current.path] ?? ""} value={draft[current.path] ?? ""} />
          </div>
        ) : null}
      </div>

      {result?.ok ? (
        <p role="status" className="flex items-start gap-2.5 border-t bg-success-soft px-5 py-3 text-sm">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
          {t("testOk")}
        </p>
      ) : null}

      {result && !result.ok ? (
        <div role="alert" className="space-y-2 border-t border-destructive/30 bg-destructive/5 px-5 py-3.5">
          <p className="flex items-start gap-2.5 text-sm font-medium text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {result.reloadFailed ? t("reloadFailed") : t("refused")}
          </p>
          {result.reloadFailed && result.message ? <p className="ms-6.5 text-sm">{result.message}</p> : null}
          {result.problems.length ? (
            <ul className="list-disc space-y-1 ps-11 text-sm">
              {result.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
          {result.output ? (
            <>
              <pre className="ms-6.5 max-h-48 overflow-auto border-l-2 border-destructive/30 pl-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-destructive/90">
                {fullOutput ? result.output : errorOutput(result.output)}
              </pre>
              {errorOutput(result.output) !== result.output ? (
                <Button type="button" variant="link" size="sm" className="ms-6.5 h-auto p-0 text-xs" onClick={() => setFullOutput((on) => !on)}>
                  {fullOutput ? t("outputErrorsOnly") : t("outputShowAll")}
                </Button>
              ) : null}
            </>
          ) : null}
          {locations.length ? (
            <div className="ms-6.5 flex flex-wrap gap-2">
              {locations.map((spot) => (
                <Button key={`${spot.path}:${spot.line}`} type="button" variant="outline" size="sm" onClick={() => goTo(spot)}>
                  {files.length > 1 ? t("goToLineIn", { line: spot.line, file: spot.name }) : t("goToLine", { line: spot.line })}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/30 px-5 py-3">
          <p className="mr-auto min-w-0 text-xs text-muted-foreground">{saving ? t("saving") : t("saveNote")}</p>
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft(baseline);
                setResult(null);
              }}
              disabled={busy}
            >
              <Undo2 className="size-4" />
              {t("discard")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={test} disabled={busy}>
            {testing ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("test")}
          </Button>
          <Button type="button" onClick={save} disabled={busy || !dirty} disabledReason={!dirty ? t("nothingToSave") : null}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("save")}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        icon={RotateCcw}
        title={t("resetTitle")}
        description={dirty ? t("resetBodyDirty") : t("resetBody")}
        confirmLabel={t("resetConfirm")}
        pending={resetting}
        onConfirm={reset}
      />
    </Card>
  );
}
