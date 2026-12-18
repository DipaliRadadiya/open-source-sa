import { useState } from "react";
import { useRouter } from "next/navigation";
import { useRefresh } from "@/hooks/use-refresh";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowRight,
  Database,
  FileText,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { PUSH_MODES } from "@/lib/schemas/application-staging";
import { pullApplicationStaging } from "@/lib/api/applications";
import { apiMessage, mayStillBeRunning } from "@/lib/api/error-message";
import { ChoiceField } from "@/components/ui/choice-field";
import { Caution } from "@/components/ui/caution";
import { SafetyCopySwitch } from "@/components/backups/safety-copy-switch";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

const MODE_ICONS = { files: FileText, database: Database, full: Layers };

// Callers must pass a key that changes on open.
export function PullStagingDialog({ appId, production, staging, open, onOpenChange }) {
  const t = useTranslations("applications.staging.pullDialog");
  const router = useRouter();
  const { refreshAndWait } = useRefresh();
  // Same default as Push: files only, which never touches a database.
  const [mode, setMode] = useState("files");
  const [pending, setPending] = useState(false);
  const [safetyCopy, setSafetyCopy] = useState(true);
  const replacesDatabase = mode === "database" || mode === "full";

  async function pull() {
    setPending(true);
    try {
      await pullApplicationStaging(appId, mode, { safetyCopy: !replacesDatabase || safetyCopy });
      await refreshAndWait();
      onOpenChange(false);
      toast.info(t("started", { domain: staging?.domain ?? "" }));
    } catch (error) {
      if (mayStillBeRunning(error)) {
        onOpenChange(false);
        toast.warning(t("stillRunning", { domain: staging?.domain ?? "" }), { duration: 20000 });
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
      icon={ArrowDownToLine}
      tone="warning"
      title={t("title")}
      description={
        <>
          <span className="font-mono break-words">{production?.domain}</span>
          <ArrowRight className="mx-1.5 inline size-3.5 align-[-2px]" aria-hidden />
          <span className="font-mono font-medium break-words text-foreground">{staging?.domain}</span>
        </>
      }
      cancelLabel={t("cancel")}
      confirmLabel={pending ? t("pulling") : t("submit")}
      confirmVariant="default"
      confirmReason={mode ? null : t("pickMode")}
      pending={pending}
      onConfirm={pull}
      className="sm:!max-w-2xl"
    >
      <div className="space-y-2">
        <Label>{t("whatToCopy")}</Label>
        <ChoiceField
          value={mode ?? ""}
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
        <>
          <Caution tone="warning" size="md">
            <p>{t(`modes.${mode}.consequence`)}</p>
          </Caution>
          {replacesDatabase ? (
            <>
              <SafetyCopySwitch
                id="staging-pull-safety-copy"
                checked={safetyCopy}
                onCheckedChange={setSafetyCopy}
                disabled={pending}
                label={t("safetyCopyLabel")}
                hint={t("safetyCopyHint")}
              />
              {!safetyCopy ? (
                <Caution tone="destructive" size="md">
                  <p>{t("noCopyWarning")}</p>
                </Caution>
              ) : null}
            </>
          ) : (
            <p className="flex items-start gap-2.5 rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              <span>{t("safetyFiles")}</span>
            </p>
          )}
        </>
      ) : null}

      <p className="text-xs leading-5 text-muted-foreground">{t("keeps")}</p>
    </ConfirmDialog>
  );
}
