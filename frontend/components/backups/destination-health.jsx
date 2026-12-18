import { cn } from "@/lib/utils";
import { ICON_TILE, ICON_TILE_TONES } from "@/components/ui/head-icon";
import Link from "@/components/ui/app-link";
import { useTranslations } from "next-intl";
import { HardDrive, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

const UPLOAD_REASONS = ["upload_artifact", "upload_stalled"];

export function DestinationHealth({ destinations, inUse, lastBackups = [] }) {
  const t = useTranslations("backups.destinationHealth");

  const used = destinations.filter((destination) => inUse.includes(destination.id));
  const failed = used.filter((destination) => destination.last_test_success === false);
  const uploadFailures = lastBackups.filter(
    (backup) => backup?.status === "failed" && UPLOAD_REASONS.includes(backup.reason),
  );
  const uploadFailed = used.filter(
    (destination) =>
      !failed.includes(destination) &&
      uploadFailures.some(
        (backup) =>
          backup.storage_destination_id === destination.id || backup.storage_destination_name === destination.name,
      ),
  );
  const untested = used.filter(
    (destination) =>
      (!destination.status || destination.status === "never_tested") && !uploadFailed.includes(destination),
  );

  if (failed.length === 0 && uploadFailed.length === 0 && untested.length === 0) return null;

  const broken = failed.length > 0 || uploadFailed.length > 0;
  const kind = failed.length > 0 ? "failed" : uploadFailed.length > 0 ? "uploadFailed" : "untested";
  const list = kind === "failed" ? failed : kind === "uploadFailed" ? uploadFailed : untested;

  return (
    <div
      data-slot="notice"
          className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 rounded-xl border p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-x-4 sm:p-4 ${
        broken ? "border-destructive/30 bg-destructive/5" : "border-warning/30 bg-warning/5"
      }`}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center sm:size-9",
          ICON_TILE,
          ICON_TILE_TONES[broken ? "destructive" : "warning"],
        )}
      >
        <TriangleAlert className="size-5" />
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold tracking-tight sm:text-base">
          {t(`${kind}Title`, { count: list.length })}
        </p>
        <p className="text-xs text-muted-foreground sm:text-sm">
          {t(`${kind}Body`, { names: list.map((d) => d.name).join(", ") })}
        </p>
      </div>

      <div className="col-start-2 sm:col-start-3 sm:row-start-1">
        <Button asChild variant={broken ? "destructive" : "outline"} size="sm" className="sm:h-9 sm:px-4">
          <Link href="/integrations/storage">
            <HardDrive className="size-4" />
            {t("action")}
          </Link>
        </Button>
      </div>
    </div>
  );
}
