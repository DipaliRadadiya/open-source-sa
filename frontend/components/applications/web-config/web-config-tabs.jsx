"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { FileCog, History } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WebConfigEditor } from "@/components/applications/web-config/web-config-editor";
import { WebConfigHistory } from "@/components/applications/web-config/web-config-history";

export function WebConfigTabs({ appId, config, revisions, historyFailed, canManage, initialTab }) {
  const t = useTranslations("applications.webConfig");
  const [tab, setTab] = useState(initialTab);

  function change(next) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "history") url.searchParams.set("tab", "history");
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }

  return (
    <Tabs value={tab} onValueChange={change} className="gap-4">
      <TabsList className="!h-auto w-fit gap-1 p-1">
        <TabsTrigger value="editor" className="gap-2 px-4 py-2">
          <FileCog className="size-4" />
          {t("tabs.editor")}
        </TabsTrigger>
        <TabsTrigger value="history" className="gap-2 px-4 py-2">
          <History className="size-4" />
          {t("tabs.history")}
          <span className="text-xs text-muted-foreground tabular-nums">{revisions.length}</span>
        </TabsTrigger>
      </TabsList>
      {/* forceMount keeps an unsaved draft when switching to History and back. */}
      <TabsContent value="editor" forceMount hidden={tab !== "editor"} className="mt-0">
        <WebConfigEditor appId={appId} config={config} canManage={canManage} />
      </TabsContent>
      <TabsContent value="history" className="mt-0">
        {historyFailed ? (
          <p className="rounded-xl border bg-muted/30 p-6 text-sm text-muted-foreground">{t("history.listFailed")}</p>
        ) : (
          <WebConfigHistory appId={appId} revisions={revisions} liveFiles={config.files} canManage={canManage} />
        )}
      </TabsContent>
    </Tabs>
  );
}
