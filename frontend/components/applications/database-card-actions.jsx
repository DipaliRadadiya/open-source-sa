"use client";

import { useState } from "react";
import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { ArrowRight, Link2, Loader2, Plus } from "lucide-react";
import { useOnDemand } from "@/hooks/use-on-demand";
import { loadEngines } from "@/lib/api/database-extras";
import { Button } from "@/components/ui/button";
import { AttachDatabaseDialog } from "@/components/applications/attach-database-dialog";
import { CreateDatabaseDialog } from "@/components/databases/create-database-dialog";

export function DatabaseCardActions({
  application,
  databases = [],
  unattached = [],
  // null means they load when the dialog opens.
  engines = null,
  warn = false,
}) {
  const t = useTranslations("applications.databaseCard");
  const [attaching, setAttaching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [opening, setOpening] = useState(false);
  const wanted = useOnDemand(loadEngines);
  const dialogEngines = engines ?? wanted.data ?? (wanted.failed ? [] : null);

  async function openCreate() {
    if (engines === null) {
      setOpening(true);
      await wanted.load();
      setOpening(false);
    }
    setCreating(true);
  }

  const first = databases[0] ?? null;

  if (first) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link href={`/databases/${first.id}`} prefetch={false}>
          {t("manage")}
          <ArrowRight className="size-3.5" />
        </Link>
      </Button>
    );
  }

  if (unattached.length === 0) {
    return (
      <>
        <Button variant={warn ? "default" : "outline"} size="sm" disabled={opening} onClick={openCreate}>
          {opening ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          {t("create")}
        </Button>
        {/* The form picks its engine when it mounts, so it waits for the list. */}
        {dialogEngines ? (
          <CreateDatabaseDialog
            engines={dialogEngines}
            open={creating}
            onOpenChange={setCreating}
            applicationId={application.id}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <Button variant={warn ? "default" : "outline"} size="sm" onClick={() => setAttaching(true)}>
        <Link2 className="size-3.5" />
        {t("attach")}
      </Button>
      <AttachDatabaseDialog
        applicationId={application.id}
        applicationName={application.name}
        databases={unattached}
        open={attaching}
        onOpenChange={setAttaching}
      />
    </>
  );
}
