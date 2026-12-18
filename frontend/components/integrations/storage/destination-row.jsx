import { useFormatter, useTranslations } from "next-intl";
import { DENIED, DisabledReasonProvider } from "@/components/ui/reason-tooltip";
import { ROW_ICON, ROW_TEXT } from "@/components/data-table/row-actions";
import { GoogleDriveConnect } from "@/components/integrations/storage/google-drive-connect";
import {
  CheckCircle2,
  CircleHelp,
  HardDrive,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CardFactCells } from "@/components/data-table/card-list";
import { describeDestination, hasCredentials, s3ServiceFor } from "@/lib/storage/providers";
import { formatBytes } from "@/lib/format/bytes";
import { BACKUP_IN_FLIGHT } from "@/lib/schemas/backup";
import { Button } from "@/components/ui/button";
import { ReasonTooltip } from "@/components/ui/reason-tooltip";
import { ActionIcon } from "@/components/ui/action-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const FAILURE_KEYS = {
  invalid_credentials: "failedCredentials",
  drive_personal: "failedDrivePersonal",
  drive_not_shared: "failedDriveNotShared",
  drive_folder_missing: "failedDriveFolderMissing",
  drive_not_a_folder: "failedDriveNotAFolder",
  drive_bad_key: "failedDriveBadKey",
  drive_quota: "failedDriveQuota",
  drive_incomplete: "failedDriveIncomplete",
  unreachable: "failedUnreachable",
  host_key_mismatch: "failedHostKey",
  invalid_private_key: "failedPrivateKey",
  root_missing: "failedRootMissing",
  mismatch: "failedMismatch",
  local_missing: "failedLocalMissing",
  local_foreign: "failedLocalForeign",
  local_not_writable: "failedLocalNotWritable",
  local_no_space: "failedLocalNoSpace",
  local_path_not_allowed: "failedLocalPath",
  local_path_link: "failedLocalPath",
  local_path_invalid: "failedLocalPath",
};

// The pieces of one destination, shared by its phone card and its table row.
function useDestinationParts({
  destination,
  canManage,
  testing,
  result,
  usage = null,
  onTest,
  onEdit,
  onReplace,
  onDelete,
}) {
  const t = useTranslations("storage");
  const format = useFormatter();
  const { location, address } = describeDestination(destination);
  const isS3 = destination.provider === "s3";
  const service = s3ServiceFor(destination);
  const secrets = hasCredentials(destination.provider);
  const free = destination.provider === "local" ? formatBytes(destination.config?.free_bytes, format) : null;
  const total = destination.provider === "local" ? formatBytes(destination.config?.total_bytes, format) : null;

  const needsConnect =
    destination.provider === "google_drive_oauth" && destination.config?.connected === false;

  const verdict = testing ? (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Loader2 className="size-3 animate-spin" />
      {t("row.testing")}
    </p>
  ) : needsConnect ? (
    <div className="space-y-1.5">
      <p className="flex items-start gap-1.5 text-xs text-warning">
        <TriangleAlert className="mt-0.5 size-3 shrink-0" />
        {t("row.needsConnect")}
      </p>
      {canManage ? <GoogleDriveConnect destination={destination} compact /> : null}
    </div>
  ) : result ? (
    <p
      className={
        result.ok
          ? "flex items-start gap-1.5 text-xs text-success"
          : result.notRun
            ? "flex items-start gap-1.5 text-xs text-muted-foreground"
            : "flex items-start gap-1.5 text-xs text-destructive"
      }
    >
      {result.ok ? <CheckCircle2 className="mt-0.5 size-3 shrink-0" /> : <TriangleAlert className="mt-0.5 size-3 shrink-0" />}
      <span>
        {result.ok ? (result.latency ? t("row.testPassedIn", { ms: result.latency }) : t("row.testPassed")) : result.message}
        {!result.ok && !result.notRun && canManage && secrets ? <ReplaceLink onClick={onReplace} /> : null}
      </span>
    </p>
  ) : (
    <StoredVerdict destination={destination} canManage={canManage} onReplace={onReplace} />
  );

  const identity = (
    <>
      <StorageLogo provider={destination.provider} service={service} />
      <div className="min-w-0 flex-1 space-y-1">
        {/* The name centred on the icon; its kind and credentials on their own line, so a wrap never
            pulls the name off the icon's centre. */}
        <div className="flex min-h-8 items-center">
          <span className="min-w-0 font-medium break-all">{destination.name}</span>
        </div>
        <div className="-mt-1 flex flex-wrap items-center gap-2 empty:hidden">
          {service || destination.provider_title ? (
            <Badge variant="outline" className="font-normal">
              {service ? t(`form.providers.${service}`) : destination.provider_title}
            </Badge>
          ) : null}
          {!secrets ? null : destination.has_credentials ? (
            <Badge variant="muted">{t("row.credentialsSet")}</Badge>
          ) : (
            <>
              <Badge variant="warning">{t("row.credentialsMissing")}</Badge>
              {canManage ? (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onReplace}>
                  {t("row.addCredentials")}
                </Button>
              ) : null}
            </>
          )}
        </div>
        {location ? <p className="truncate font-mono text-xs text-muted-foreground">{location}</p> : null}
        {address ? (
          <p className="truncate font-mono text-xs text-muted-foreground">{address}</p>
        ) : isS3 ? (
          <p className="text-xs text-muted-foreground">{t("row.awsDefault")}</p>
        ) : null}
        {isS3 ? <p className="text-xs text-muted-foreground">{destination.config?.region || t("row.regionDefault")}</p> : null}
        {free && total ? <p className="text-xs text-muted-foreground tabular-nums">{t("row.diskFree", { free, total })}</p> : null}
      </div>
    </>
  );

  const backups =
    usage === null ? (
      <p className="text-muted-foreground">—</p>
    ) : usage.applications > 0 ? (
      <>
        <p className="text-foreground">{t("row.usedBy", { count: usage.applications })}</p>
        <LastBackupLine backup={usage.lastBackup} />
      </>
    ) : (
      <p className="text-muted-foreground">{t("row.notUsed")}</p>
    );

  const lastTest = verdict;
  const added = <p className="text-sm text-muted-foreground">{destination.created_at_human ?? "—"}</p>;

  const actions = (
    <div className="flex shrink-0 items-center gap-1">
      <ReasonTooltip reason={!canManage ? DENIED : !destination.has_credentials ? t("row.testNeedsCredentials") : null}>
        <Button
          type="button"
          variant="ghost"
          className={ROW_TEXT}
          onClick={onTest}
          disabled={!canManage || testing || !destination.has_credentials}
        >
          <ActionIcon icon={PlugZap} pending={testing} className="size-3.5" />
          {t("row.test")}
        </Button>
      </ReasonTooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button className={ROW_ICON} type="button" variant="ghost" size="icon" aria-label={t("row.actions")}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit} disabled={!canManage}>
            <Pencil className="size-3.5" />
            {t("row.edit")}
          </DropdownMenuItem>
          {secrets ? (
            <DropdownMenuItem onSelect={onReplace} disabled={!canManage}>
              <KeyRound className="size-3.5" />
              {t("row.replace")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={onDelete} disabled={!canManage} variant="destructive">
            <Trash2 className="size-3.5" />
            {t("row.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return { identity, backups, lastTest, added, actions };
}

// One cell of the table (`part`: identity, backups, lastTest, added or actions).
export function DestinationCell({ part, canManage, ...props }) {
  const parts = useDestinationParts({ canManage, ...props });
  const content =
    part === "identity" ? (
      <div className="flex min-w-0 gap-3 whitespace-normal">{parts.identity}</div>
    ) : part === "actions" ? (
      <div className="flex justify-end [&>div]:flex-nowrap">{parts.actions}</div>
    ) : (
      <div className={cn("space-y-0.5 whitespace-normal", part === "backups" && "text-xs")}>{parts[part]}</div>
    );
  return <DisabledReasonProvider denied={!canManage}>{content}</DisabledReasonProvider>;
}

// Below the table width, a card as on Central: the destination with Test and ⋯ in the head, then
// Backups, Last test and Added in framed fact cells.
export function DestinationCard(props) {
  const t = useTranslations("storage");
  const { identity, backups, lastTest, added, actions } = useDestinationParts(props);
  return (
    <DisabledReasonProvider denied={!props.canManage}>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 gap-3">{identity}</div>
          <div className="ms-auto">{actions}</div>
        </div>
        <CardFactCells
          items={[
            { key: "backups", label: t("row.colBackups"), children: <div className="space-y-0.5 text-xs">{backups}</div> },
            { key: "test", label: t("row.colTest"), children: <div className="space-y-0.5">{lastTest}</div> },
            { key: "added", label: t("row.colAdded"), children: added },
          ]}
        />
      </div>
    </DisabledReasonProvider>
  );
}

function StoredVerdict({ destination, canManage, onReplace }) {
  const t = useTranslations("storage");
  const { status, last_test_success: success, last_tested_at_human: when } = destination;

  if (!status || status === "never_tested") {
    return (
      <p className="flex items-start gap-1.5 pt-0.5 text-start text-xs text-muted-foreground">
        <CircleHelp className="mt-0.5 size-3 shrink-0" />
        {t(hasCredentials(destination.provider) ? "row.neverTested" : "row.neverTestedFolder")}
      </p>
    );
  }

  if (success) {
    return (
      <p className="flex items-start gap-1.5 pt-0.5 text-start text-xs text-muted-foreground">
        <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-success" />
        {when ? t("row.lastTestedOk", { when }) : t("row.testPassed")}
      </p>
    );
  }

  return (
    <p className="flex items-start gap-1.5 pt-0.5 text-start text-xs text-destructive">
      <TriangleAlert className="mt-0.5 size-3 shrink-0" />
      <span>
        {t(`row.${FAILURE_KEYS[destination.last_test_error] ?? "failed"}`, { when: when ?? "" })}
        {destination.last_test_error === "invalid_credentials" && canManage ? (
          <ReplaceLink onClick={onReplace} />
        ) : null}
      </span>
    </p>
  );
}

function LastBackupLine({ backup }) {
  const t = useTranslations("storage");
  if (!backup) return null;
  if (BACKUP_IN_FLIGHT.includes(backup.status)) {
    return (
      <p className="flex items-center gap-1.5 text-muted-foreground">
        <Loader2 className="size-3 shrink-0 animate-spin" />
        {t("row.backingUp")}
      </p>
    );
  }
  if (!backup.created_at_human) return null;
  if (backup.status === "failed") {
    return (
      <p className="flex items-start gap-1.5 text-destructive">
        <TriangleAlert className="mt-0.5 size-3 shrink-0" />
        {t("row.lastBackupFailed", { when: backup.created_at_human })}
      </p>
    );
  }
  return <p className="text-muted-foreground">{t("row.lastBackup", { when: backup.created_at_human })}</p>;
}

function ReplaceLink({ onClick }) {
  const t = useTranslations("storage");
  return (
    <>
      {" "}
      <button
        type="button"
        onClick={onClick}
        className="ms-1 rounded-sm font-medium whitespace-nowrap text-primary underline underline-offset-2 hover:no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {t("row.replace")}
      </button>
    </>
  );
}

// The brand's logo where there is one (Wasabi, Backblaze B2, Cloudflare R2, DigitalOcean Spaces,
// Google Drive), as on Central; AWS, other S3, FTP, SFTP and this server keep the drive icon.
const SERVICE_LOGOS = { b2: "b2", r2: "r2", wasabi: "wasabi", spaces: "spaces" };
const PROVIDER_LOGOS = { google_drive: "google-drive", google_drive_oauth: "google-drive" };

function StorageLogo({ provider, service }) {
  const logo = (provider === "s3" ? SERVICE_LOGOS[service] : PROVIDER_LOGOS[provider]) ?? null;
  if (!logo) {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground" aria-hidden>
        <HardDrive className="size-4" />
      </span>
    );
  }
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG mark */}
      <img src={`/storage-providers/${logo}.svg`} alt="" className="size-5" />
    </span>
  );
}
