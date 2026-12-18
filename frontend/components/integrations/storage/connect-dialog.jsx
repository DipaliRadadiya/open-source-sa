import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRefresh } from "@/hooks/use-refresh";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ExternalLink, HardDrive, Loader2 } from "lucide-react";
import { createStorageDestinationSchema } from "@/lib/schemas/storage";
import { defaultConfig, keyDocsUrl, providerForPreset } from "@/lib/storage/providers";
import { createDestination, deleteDestination } from "@/lib/api/storage";
import { probeDestination, probeDetails } from "@/lib/storage/probe";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { markTakenName } from "@/lib/storage/name-taken";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";
import { FormModal } from "@/components/ui/form-modal";
import { Form } from "@/components/ui/form";
import { DestinationFormFields } from "@/components/integrations/storage/destination-form-fields";
import { GoogleDriveSetup } from "@/components/integrations/storage/google-drive-setup";

const DEFAULT_PRESET = "aws";

export function ConnectDestinationDialog({ open, onOpenChange, oauthRedirectUri, localSettings = null, existingNames = [], initialPreset = null }) {
  const t = useTranslations("storage.connect");
  const { refreshAndWait } = useRefresh();

  // The preset picks the schema, and a resolver can't be rebuilt from a value it's validating.
  const startPreset = initialPreset ?? DEFAULT_PRESET;
  const [preset, setPreset] = useState(startPreset);
  const provider = providerForPreset(preset);
  // Krishna, 16 Dec: wrong details used to save with a green "added" and fail afterwards.
  // Now the connection is tested before the popup closes; a failure is shown here, nothing kept.
  const [phase, setPhase] = useState("idle");
  const [testError, setTestError] = useState(null);
  // The message sits above the form while the button is at the bottom: bring it into view.
  const testErrorRef = useRef(null);
  useEffect(() => {
    if (testError) testErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [testError]);

  const resolver = useMemo(() => zodResolver(createStorageDestinationSchema(preset, localSettings)), [preset, localSettings]);

  const form = useForm({
    resolver,
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      name: "",
      prefix: "",
      config: defaultConfig(providerForPreset(startPreset), localSettings),
    },
  });

  async function onSubmit(values) {
    setTestError(null);
    const payload = {
      name: values.name.trim(),
      provider,
      prefix: values.prefix?.trim() || undefined,
      config: cleanConfig(values.config),
    };
    // "This server" and Google sign-in can only be tested once added.
    const testFirst = provider !== "local" && provider !== "google_drive_oauth";
    try {
      // Dipali, 16 Dec: details that fail the test are never saved, not even for a moment.
      if (testFirst) {
        setPhase("testing");
        const verdict = await probeDetails(payload, t("testFailedHere"), t("testNotRunUnsaved"));
        if (!verdict.ok) {
          setTestError(verdict.message);
          return;
        }
      }

      setPhase("saving");
      const { data } = await createDestination(payload);
      const created = data?.storage_destination;

      if (data?.existing) {
        await refreshAndWait();
        toast.info(data.message ?? t("alreadyAdded", { name: created?.name ?? "" }));
        onOpenChange?.(false);
        reset(startPreset);
        return;
      }

      if (created && provider === "google_drive_oauth") {
        await refreshAndWait();
        toast.success(t("added"));
        onOpenChange?.(false);
        reset(startPreset);
        toast.info(t("addedNeedsConnect"), { duration: 8000 });
        return;
      }

      // Tested above, except "This server": test it now, and take it away again if it fails.
      // SFTP is tested once more after adding, which pins its host key (the pre-test doesn't).
      let verdict = { ok: true, notRun: !testFirst };
      if (created?.id && (provider === "local" || provider === "sftp")) {
        setPhase("testing");
        verdict = await probeDestination(created.id, t("testFailedHere"), t("testNotRun"));
        if (testFirst && verdict.notRun) verdict = { ok: true, notRun: false };
      }

      if (provider === "local" && !verdict.ok && !verdict.notRun) {
        const removed = await deleteDestination(created.id).then(() => true, () => false);
        if (removed) {
          setTestError(verdict.message);
          return;
        }
      }

      await refreshAndWait();
      toast.success(t("added"), data?.folder?.message ? { description: data.folder.message } : undefined);
      onOpenChange?.(false);
      reset(startPreset);
      if (verdict.ok && !verdict.notRun) toast.success(t("testPassed"));
      else if (!verdict.ok) toast.error(verdict.message, { duration: 10000 });
    } catch (error) {
      handleValidationError(error, form, { fallback: t("failed") });
      markTakenName(error, form, values.name, existingNames);
    } finally {
      setPhase("idle");
    }
  }

  const submitting = form.formState.isSubmitting;
  const keyDocs = provider === "google_drive_oauth" ? null : keyDocsUrl(preset);

  function reset(nextPreset) {
    setTestError(null);
    setPreset(nextPreset);
    form.reset({
      name: "",
      prefix: "",
      config: defaultConfig(providerForPreset(nextPreset), localSettings),
    });
  }

  function handlePresetChange(next) {
    const nextProvider = providerForPreset(next);
    setPreset(next);

    if (nextProvider !== provider) {
      form.reset({
        name: form.getValues("name"),
        prefix: form.getValues("prefix"),
        config: defaultConfig(nextProvider, localSettings),
      });
      return;
    }

    if (form.formState.isSubmitted) form.trigger(["config.endpoint", "config.region"]);
  }

  function handleOpenChange(next) {
    if (!next) reset(startPreset);
    onOpenChange?.(next);
  }

  return (
    <Form {...form}>
      <FormModal
        open={open}
        onOpenChange={handleOpenChange}
        asForm
        onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}
        icon={HardDrive}
        title={t("title")}
        description={t("subtitle")}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
              {submitting ? (phase === "testing" ? t("testing") : t("saving")) : t("submit")}
            </Button>
          </>
        }
      >
        {testError ? (
          <div ref={testErrorRef} role="alert" className="scroll-mt-4">
            <Caution tone="destructive" size="md">
              <p className="font-medium">{t("notSavedTitle")}</p>
              <p>{testError}</p>
            </Caution>
          </div>
        ) : null}

        <DestinationFormFields
          form={form}
          preset={preset}
          localSettings={localSettings}
          onPresetChange={handlePresetChange}
          disabled={submitting}
        />

        {provider === "google_drive_oauth" ? (
          <GoogleDriveSetup redirectUri={oauthRedirectUri} defaultOpen />
        ) : null}

        {provider === "google_drive_oauth" || provider === "local" ? null : (
          <div className="rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            {provider === "s3" ? t("permissionsNote") : t("permissionsNoteRemote")}
          </div>
        )}

        {keyDocs ? (
          <a
            href={keyDocs}
            target="_blank"
            rel="noreferrer noopener"
            className="relative after:absolute after:-inset-x-1 after:-inset-y-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("keyDocs")}
            <ExternalLink className="size-3" />
          </a>
        ) : null}

        {provider === "local" ? null : <p className="text-xs text-muted-foreground">{t("credentialsNote")}</p>}
      </FormModal>
    </Form>
  );
}

// Drop empty keys (password: "" would be stored and used) but keep booleans (dropping false re-enables TLS).
function cleanConfig(config = {}) {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) =>
      typeof value === "boolean" ? true : String(value ?? "").trim() !== "",
    ),
  );
}
