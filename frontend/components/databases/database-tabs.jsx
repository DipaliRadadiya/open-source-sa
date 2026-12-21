"use client";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { SkCard } from "@/components/ui/skeleton-kit";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const VALUES = ["overview", "users", "tables", "exports", "backups"];
const LEGACY = {};
// The server sends these tabs only when the address asks for them.
const ON_DEMAND = ["exports", "backups"];

export function TabLoading() {
  return (
    <div aria-busy="true">
      <SkCard>
        <div className="space-y-4">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      </SkCard>
    </div>
  );
}

export function DatabaseTabs({ overview, users, tables, exports: exportsNode, backups: backupsNode, counts, tablesBadge = null, initial, mongo = false }) {
  const t = useTranslations("databases.tabs");
  const tTables = useTranslations("databases.tables");
  const router = useRouter();
  const [asked, setAsked] = useState(null);
  const [tab, setTab] = useState(() => {
    const wanted = LEGACY[initial] ?? initial;
    return VALUES.includes(wanted) ? wanted : "overview";
  });
  const [seenInitial, setSeenInitial] = useState(initial);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    const wanted = LEGACY[initial] ?? initial;
    // An answer to our own request must not pull back someone who has moved to another tab.
    if (VALUES.includes(wanted) && wanted !== asked) setTab(wanted);
    setAsked(null);
  }

  const sections = [
    { value: "overview", label: t("overview"), count: null, node: overview },
    { value: "users", label: t("users"), count: counts.users, node: users },
    { value: "tables", label: mongo ? tTables("titleMongo") : t("tables"), count: null, badge: tablesBadge, node: tables },
    { value: "exports", label: t("exports"), count: counts.exports, node: exportsNode },
    { value: "backups", label: t("backups"), count: null, node: backupsNode },
  ];

  function select(next) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    if (ON_DEMAND.includes(next) && !sections.find((section) => section.value === next).node) {
      setAsked(next);
      startTransition(() => router.replace(`${url.pathname}${url.search}`, { scroll: false }));
      return;
    }
    window.history.replaceState(null, "", url);
  }

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={select} className="gap-4">
        <ScrollFade className="-mx-1 px-1 pb-1">
          <TabsList className="!h-auto w-fit gap-1 p-1">
            {sections.map((section) => (
              <TabsTrigger
                key={section.value}
                value={section.value}
                className="!h-auto gap-2 px-4 py-2"
              >
                {section.label}
                {section.badge ?? null}
                {section.count === null ? null : (
                  <Badge variant="secondary" className="ml-1.5 font-normal tabular-nums">
                    {section.count}
                  </Badge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </ScrollFade>

        {sections.map((section) => (
          <TabsContent key={section.value} value={section.value}>
            {section.node ?? <TabLoading />}
          </TabsContent>
        ))}
      </Tabs>

    </div>
  );
}
