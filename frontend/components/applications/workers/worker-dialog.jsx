import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Loader2, Cog, Pencil, ChevronDown, TriangleAlert } from "lucide-react";
import { Caution } from "@/components/ui/caution";
import { workerFormSchemaFor, WORKER_FORM_DEFAULTS } from "@/lib/schemas/worker";
import { createWorker, updateWorker } from "@/lib/api/workers";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { apiMessage } from "@/lib/api/error-message";
import { useRefresh } from "@/hooks/use-refresh";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { Button } from "@/components/ui/button";
import { WorkerAdvancedFields } from "@/components/applications/workers/worker-advanced-fields";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FormModal } from "@/components/ui/form-modal";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from "@/components/ui/form";
import { WorkerCommandField } from "@/components/applications/workers/worker-command-field";
import { WorkerKindField } from "@/components/applications/workers/worker-kind-field";
import { workerKinds, workerStarters } from "@/lib/applications/worker-kind";
import { useWorkerSite } from "@/components/applications/workers/worker-site-context";
import { keepInteger } from "@/lib/format/keep-integer";

function valuesFrom(worker) {
  return {
    name: worker.name,
    command: worker.command,
    kind: worker.kind,
    processes: worker.processes,
    directory: worker.directory ?? "",
    stop_wait_seconds: worker.stop_wait_seconds ?? 30,
    // user, not effective_user: don't save the fallback as a choice.
    user: worker.user ?? "",
    log_file: worker.log_file ?? "",
    log_level: worker.log_level ?? "",
    extra_config: worker.extra_config ?? "",
    auto_start: worker.auto_start ?? true,
    auto_restart: worker.auto_restart,
    restart_on_deploy: worker.restart_on_deploy,
    enabled: worker.enabled,
  };
}

// Add a worker, or edit `worker` when one is given.
export function WorkerDialog({ worker = null, open, onOpenChange, appId, presets = [], workers = [], seed, siteUser = null }) {
  const t = useTranslations("applications.workers");
  const { pending: refreshing, refresh, refreshThen } = useRefresh();
  const [installing, setInstalling] = useState(null);
  const editing = Boolean(worker);
  const mode = editing ? "edit" : "create";
  const hasStarters = workerStarters(presets).length > 0;
  const emptyValues = () => (editing ? valuesFrom(worker) : WORKER_FORM_DEFAULTS);

  const { appRoot } = useWorkerSite();
  const form = useForm({
    resolver: zodResolver(workerFormSchemaFor(appRoot)),
    defaultValues: emptyValues(),
  });

  // Keyed on the id, not the object: the list is polled, so the object changes every tick.
  useEffect(() => {
    if (!open) return;
    if (editing) {
      form.reset(valuesFrom(worker));
      return;
    }
    const preset = seed ? presets.find((p) => p.key === seed) : null;
    form.reset({
      ...WORKER_FORM_DEFAULTS,
      ...(preset
        ? { name: preset.title, command: preset.command, kind: preset.kind }
        : null),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, seed, worker?.id]);

  function onPickPreset(preset) {
    form.setValue("kind", preset.kind, { shouldValidate: true });
    if (preset.command) {
      form.setValue("command", preset.command, { shouldValidate: true });
    } else {
      form.setValue("command", preset.command);
      form.clearErrors("command");
    }
    if (!editing && !form.getValues("name")) {
      form.setValue("name", preset.title, { shouldValidate: true });
    }
  }

  async function onSubmit(values) {
    setInstalling(null);
    form.clearErrors("root.server");

    const payload = {
      ...values,
      name: values.name.trim(),
      command: values.command.trim(),
      directory: values.directory?.trim() || undefined,
      user: undefined,
      log_file: values.log_file?.trim() || undefined,
      log_level: values.log_level || undefined,
      extra_config: values.extra_config?.trim() || undefined,
      auto_start: values.auto_start,
    };

    try {
      if (editing) {
        await updateWorker(appId, worker.id, payload);
      } else {
        const response = await createWorker(appId, payload);
        if (response?.status === 202) {
          toast.info(response.data?.message ?? t("toast.installingSupervisor"));
          setInstalling(response.data?.message ?? t("toast.installingSupervisor"));
          return;
        }
      }

      refreshThen(() => {
        toast.success(t(editing ? "toast.updated" : "toast.created"));
        onOpenChange?.(false);
      });
    } catch (error) {
      if (!error.response?.data?.errors && (error.response?.status ?? 0) >= 500) {
        form.setError("root.server", { message: apiMessage(error, t(`${mode}.failed`)) });
        if (editing) refresh();
        scrollToFirstError();
        return;
      }
      handleValidationError(error, form, { formError: true, unrendered: ["kind"] });
      if (error.response?.data?.reason === "worker_did_not_start") {
        form.setError("root.server", { message: apiMessage(error, t(`${mode}.failed`)) });
        // the server put the old command back; don't let the list show the refused one
        if (editing) refresh();
      }
      scrollToFirstError();
    }
  }

  const isSubmitting = form.formState.isSubmitting || refreshing;
  const serverError = form.formState.errors.root?.server?.message;
  const others = editing ? workers.filter((w) => w.id !== worker.id) : workers;

  function handleOpenChange(next) {
    if (!next) {
      form.reset(emptyValues());
      setInstalling(null);
    }
    onOpenChange?.(next);
  }

  return (
    <Form {...form}>
      <FormModal
        open={open}
        onOpenChange={handleOpenChange}
        asForm
        onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}
        icon={editing ? Pencil : Cog}
        title={t(`${mode}.title`)}
        description={t(editing || hasStarters ? `${mode}.subtitle` : "create.subtitleCustom")}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => handleOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              {isSubmitting ? t("saving") : t(`${mode}.submit`)}
            </Button>
          </>
        }
      >
        {installing ? <Caution>{installing}</Caution> : null}

        {serverError ? (
          <p
            role="alert"
            data-form-error
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm leading-relaxed text-destructive"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel required hint={t("form.nameHint")}>{t("form.name")}</FormLabel>
                <FormControl>
                  <Input placeholder={t("form.namePlaceholder")} autoComplete="off" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="processes"
            render={({ field }) => (
              <FormItem>
                <FormLabel required hint={t("form.processesHint")}>{t("form.processes")}</FormLabel>
                <FormControl>
                  <Input
                    placeholder="1"
                    inputMode="numeric"
                    {...field}
                    onChange={(event) => field.onChange(keepInteger(event.target.value))}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* Only "Custom" to choose from (a Node app): nothing to pick, so no Type field. */}
        {workerKinds(presets, form.getValues("kind")).length > 1 ? (
          <WorkerKindField form={form} presets={presets} workers={others} />
        ) : null}

        <WorkerCommandField form={form} presets={hasStarters ? presets : []} workers={others} onPick={onPickPreset} />

        <FormField
          control={form.control}
          name="restart_on_deploy"
          render={({ field }) => (
            <FormItem className="flex items-center justify-between rounded-lg border px-3 py-2.5">
              <div className="space-y-0.5">
                <FormLabel hint={t("form.restartOnDeployHint")}>{t("form.restartOnDeploy")}</FormLabel>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="auto_restart"
          render={({ field }) => (
            <FormItem className="flex items-center justify-between rounded-lg border px-3 py-2.5">
              <div className="space-y-0.5">
                <FormLabel hint={t("form.autoRestartHint")}>{t("form.autoRestart")}</FormLabel>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="enabled"
          render={({ field }) => (
            <FormItem className="flex items-center justify-between rounded-lg border px-3 py-2.5">
              <div className="space-y-0.5">
                <FormLabel hint={t("form.enabledHint")}>{t("form.enabled")}</FormLabel>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />

        <Collapsible key={String(open)}>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="group -ml-2 gap-1 text-xs font-medium text-muted-foreground"
            >
              <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
              {t("form.advanced")}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-4 pt-3">
            <WorkerAdvancedFields form={form} runsAs={editing ? worker.effective_user : siteUser} />
          </CollapsibleContent>
        </Collapsible>
      </FormModal>
    </Form>
  );
}
