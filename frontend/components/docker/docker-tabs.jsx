"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Database, HardDrive, Network } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollFade } from "@/components/ui/scroll-fade";

const TABS = ["databases", "networks", "volumes"];
const ICONS = { databases: Database, networks: Network, volumes: HardDrive };
const TRIGGER = "!h-auto gap-2 px-4 py-2";

// Three lists made one long page, so each gets a tab; ?tab= opens one directly (the Databases
// page links to ?tab=databases). forceMount keeps a half-filled dialog across a switch.
export function DockerTabs({ counts, panels }) {
  const t = useTranslations("docker.tabs");
  const searchParams = useSearchParams();
  const initial = TABS.includes(searchParams.get("tab")) ? searchParams.get("tab") : "databases";
  const [tab, setTab] = useState(initial);

  const onChange = useCallback((next) => {
    setTab(next);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", next);
    window.history.replaceState(null, "", `?${params.toString()}`);
  }, []);

  return (
    <Tabs value={tab} onValueChange={onChange} className="gap-4">
      <ScrollFade className="-mx-1 px-1 pb-1">
        <TabsList className="!h-auto w-fit gap-1 p-1">
          {TABS.map((name) => {
            const Icon = ICONS[name];
            return (
              <TabsTrigger key={name} value={name} className={TRIGGER}>
                <Icon className="size-4" />
                {t(name)}
                {counts[name] != null ? (
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">{counts[name]}</span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </ScrollFade>
      {TABS.map((name) => (
        <TabsContent key={name} value={name} forceMount className="data-[state=inactive]:hidden">
          {panels[name]}
        </TabsContent>
      ))}
    </Tabs>
  );
}
