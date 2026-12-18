import { useState } from "react";
import { useRouter } from "next/navigation";
import { useRefresh } from "@/hooks/use-refresh";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Archive,
  ArrowRight,
  ArrowUpFromLine,
  Database,
  ExternalLink,
  FileText,
  Layers,
} from "lucide-react";
import { PUSH_MODES } from "@/lib/schemas/application-staging";

const MODE_ICONS = { files: FileText, database: Database, full: Layers };
import { pushApplicationStaging } from "@/lib/api/applications";
import { apiMessage, mayStillBeRunning } from "@/lib/api/error-message";
import { ChoiceField } from "@/components/ui/choice-field";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Caution } from "@/components/ui/caution";
import { SafetyCopySwitch } from "@/components/backups/safety-copy-switch";
import { TypeToConfirm } from "@/components/ui/type-to-confirm";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

// Use a fresh key on each open so a previous confirmation cannot authorize another push.
export function PushStagingDialog({ appId, production, staging, open, onOpenChange, canBackUp = false }) {
  const t = useTranslations("applications.staging.pushDialog");
  const router = useRouter();
  const { refreshAndWait } = useRefresh();
  const [mode, setMode] = useState("files");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [backup, setBackup] = useState(canBackUp);
  const [safetyCopy, setSafetyCopy] = useState(true);
  const replacesDatabase = mode === "database" || mode === "full";
  const savesDatabase = replacesDatabase && safetyCopy;

  const domain = production?.domain ?? "";
  const matches = confirm.trim() === domain && domain !== "";
  const blocker = !mode ? t("pickMode") : !matches ? t("typeToUnlock") : null;

  async function push() {
    setPending(true);
    try {
      await pushApplicationStaging(appId, mode, { backup: canBackUp && backup, safetyCopy: !replacesDatabase || safetyCopy });
      await refreshAndWait();
      onOpenChange(false);
      toast.info(t("started", { domain }));
    } catch (error) {
      if (mayStillBeRunning(error)) {
        onOpenChange(false);
        toast.warning(t("stillRunning", { domain }), { duration: 20000 });
        router.refresh();
        return;
      }
      toast.error(apiMessage(error, t("failed")));
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      icon={ArrowUpFromLine}
      tone="destructive"
      title={t("title")}
      description={
        <>
          <span className="font-mono break-words">{staging?.domain}</span>
          <ArrowRight className="mx-1.5 inline size-3.5 align-[-2px]" aria-hidden />
          <span className="font-mono font-medium break-words text-foreground">{domain}</span>
          {staging?.created_at_human ? (
            <span className="block pt-1 text-xs">{t("copyAge", { age: staging.created_at_human })}</span>
          ) : null}
        </>
      }
      cancelLabel={t("cancel")}
      confirmLabel={pending ? t(canBackUp && backup ? "pushingWithBackup" : "pushing") : t("submit")}
      confirmReason={blocker}
      pending={pending}
      onConfirm={push}
      className="sm:!max-w-2xl"
    >
      {canBackUp ? (
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
          <Checkbox
            id="staging-push-backup"
            checked={backup}
            onCheckedChange={(value) => setBackup(value === true)}
            disabled={pending}
            className="mt-0.5"
          />
          <div className="space-y-1">
            <Label htmlFor="staging-push-backup" className="text-sm font-medium">{t("backupToggle")}</Label>
            <p className="text-xs leading-5 text-muted-foreground">
              {t(backup ? "backupOn" : savesDatabase ? "backupOffWithCopy" : "backupOff")}
            </p>
          </div>
        </div>
      ) : (
        <p className="flex items-start gap-2.5 text-sm">
          <Archive className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            {t.rich(savesDatabase ? "backupFirstWithCopy" : "backupFirst", {
              link: (chunks) => (
                <a
                  href={`/applications/${appId}/backups`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4"
                >
                  {chunks}
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ),
            })}
          </span>
        </p>
      )}

      <div className="space-y-2">
        <Label>{t("whatToPush")}</Label>
        <ChoiceField
          value={mode}
          onChange={setMode}
          disabled={pending}
          variant="card"
          options={PUSH_MODES.map((value) => ({
            value,
            label: t(`modes.${value}.label`),
            hint: t(`modes.${value}.summary`),
            icon: MODE_ICONS[value],
          }))}
        />
      </div>

      {mode ? (
        <Caution tone="warning" size="md">
          <p>{t(`modes.${mode}.consequence`)}</p>
        </Caution>
      ) : null}

      {replacesDatabase ? (
        <SafetyCopySwitch
          id="staging-push-safety-copy"
          checked={safetyCopy}
          onCheckedChange={setSafetyCopy}
          disabled={pending}
          label={t("safetyCopyLabel")}
          hint={t("safetyCopyHint")}
        />
      ) : null}
      {replacesDatabase && !safetyCopy ? (
        <Caution tone="destructive" size="md">
          <p>{t("noCopyWarning")}</p>
        </Caution>
      ) : null}

      <p className="text-xs leading-5 text-muted-foreground">
        {t(replacesDatabase && !safetyCopy ? "whileRunningNoCopy" : "whileRunning")}
      </p>

      <TypeToConfirm
        id="staging-push-confirm"
        value={domain}
        copyLabel={t("copyDomain")}
        confirm={confirm}
        onChange={setConfirm}
        disabled={pending}
        matches={matches}
      />
    </ConfirmDialog>
  );
}
