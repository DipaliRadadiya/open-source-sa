import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { attachedApplication } from "@/lib/backups/database-availability";
import { ChevronRight } from "lucide-react";
import { CardFactCells, CardList, CardListItem } from "@/components/data-table/card-list";
import { DatabaseRowActions } from "@/components/databases/database-row-actions";
import { userCount } from "@/lib/databases/phpmyadmin-state";
import { SizeText } from "@/components/ui/size-text";

export function DatabasesCards({
  databases = [],
  canManage = false,
  showEngine = false,
  engineName,
  lastBackup = {},
  backupsUnknown = false,
  phpmyadminSites = null,
  adminerSites = null,
  installable = {},
  onDelete,
  applications = [],
  canOpenApplications = false,
  onAttach = null,
}) {
  const t = useTranslations("databases");

  return (
    <CardList className="sm:grid-cols-1">
      {databases.map((database) => {
        const backup = lastBackup?.[database.id];
        const users = userCount(database);
        const attached = attachedApplication(database, applications);
        const ownedBy = attached?.name ? attached : null;
        const orphanUnknown = Boolean(attached) && !ownedBy;

        return (
          <CardListItem key={database.id}>
            {/* The database name already opens the detail page, so omit the Manage button. */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/databases/${database.id}`}
                  className="group flex items-center gap-1.5 font-mono text-sm font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                >
                  <span className="truncate">{database.name}</span>
                  <ChevronRight className="size-3.5 shrink-0 opacity-60" />
                </Link>
                {showEngine ? <p className="mt-0.5 text-xs text-muted-foreground">{engineName(database.engine)}</p> : null}
              </div>
              <DatabaseRowActions
                menu
                showManage={false}
                className="-mt-1 flex shrink-0 items-center gap-1.5"
                database={database}
                onDelete={onDelete}
                canManage={canManage}
                phpmyadminSites={phpmyadminSites}
                adminerSites={adminerSites}
                installable={installable}
              />
            </div>

            <CardFactCells
              items={[
                {
                  key: "application",
                  label: t("columns.application"),
                  children: ownedBy && canOpenApplications ? (
                    <Link href={`/applications/${ownedBy.id}`} prefetch={false} className="underline-offset-4 hover:underline">
                      {ownedBy.name}
                    </Link>
                  ) : ownedBy ? (
                    <span>{ownedBy.name}</span>
                  ) : orphanUnknown ? (
                    <span className="text-muted-foreground">{t("columns.applicationUnknown")}</span>
                  ) : onAttach ? (
                    <button
                      type="button"
                      onClick={() => onAttach(database)}
                      className="rounded-sm text-left text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                      aria-label={`${t("columns.notLinked")}. ${t("columns.attachFor", { name: database.name })}`}
                    >
                      {t("columns.notLinked")}
                    </button>
                  ) : (
                    <span className="text-muted-foreground">{t("columns.notLinked")}</span>
                  ),
                },
                { key: "size", label: t("columns.size"), children: <span className="tabular-nums"><SizeText value={database.size_human} /></span> },
                { key: "users", label: t("columns.users"), children: <span className={users === 0 ? "tabular-nums text-muted-foreground" : "tabular-nums"}>{users}</span> },
                {
                  key: "export",
                  label: t("columns.lastExport"),
                  children: backup ? (
                    backup.finished_at_human ?? backup.created_at_human ?? "—"
                  ) : backupsUnknown ? (
                    "—"
                  ) : (
                    <span className="text-muted-foreground">{t("columns.neverExported")}</span>
                  ),
                },
                { key: "created", label: t("columns.created"), children: database.created_at_human ?? "—" },
              ]}
            />
          </CardListItem>
        );
      })}
    </CardList>
  );
}
