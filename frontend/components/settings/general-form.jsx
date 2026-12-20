"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRefresh } from "@/hooks/use-refresh";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { DisabledReasonProvider } from "@/components/ui/reason-tooltip";
import { Clock, Server, TriangleAlert } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { generalFormSchema } from "@/lib/schemas/settings";
import { updateGeneralSettings } from "@/lib/api/settings";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { validationMessage } from "@/lib/settings/validation-message";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Form, FormField, FormControl } from "@/components/ui/form";
import {
  Row,
  Section,
  SectionActions,
} from "@/components/settings/setting-row";
import { TimezoneField } from "@/components/settings/timezone-field";
import { forgetServerIdentity } from "@/hooks/use-server-identity";

export function GeneralForm({ general, canManage, timezones = [], changedBy }) {
  const t = useTranslations("settings.server");
  const tv = useTranslations("settings.validation");
  const { refreshAndWait } = useRefresh();

  const defaults = {
    hostname: general?.hostname ?? "",
    timezone: general?.timezone ?? "UTC",
    ntp: general?.ntp ?? true,
  };

  const form = useForm({
    resolver: zodResolver(generalFormSchema),
    mode: "onBlur",
    defaultValues: defaults,
  });

  // Changing the zone moves cron jobs and scheduled restarts to the new clock, so ask first.
  const [zoneChange, setZoneChange] = useState(null);
  const [saving, setSaving] = useState(false);

  function onSubmit(values) {
    if (values.timezone !== defaults.timezone) {
      setZoneChange(values);
      return undefined;
    }
    return save(values);
  }

  async function confirmZoneChange() {
    setSaving(true);
    try {
      await save(zoneChange);
    } finally {
      setSaving(false);
      setZoneChange(null);
    }
  }

  async function save(values) {
    try {
      await updateGeneralSettings(values);
      form.reset(values);
      await refreshAndWait();
      forgetServerIdentity();
      toast.success(t("saved"));
    } catch (error) {
      handleValidationError(error, form, { fallback: t("saveFailed") });
    }
  }

  return (
    <DisabledReasonProvider reason={canManage ? null : t("noPermission")}>
      <Form {...form}>
        <form noValidate onSubmit={form.handleSubmit(onSubmit, () => scrollToFirstError())}>
          <Section
            icon={Server}
            title={t("title")}
            readOnly={!canManage}
            changedBy={changedBy}
            actions={
              <SectionActions
                label={t("save")}
                isDirty={form.formState.isDirty}
                pending={form.formState.isSubmitting || saving}
                onDiscard={() => form.reset(defaults)}
                canManage={canManage}
              />
            }
          >
            <FormField
              control={form.control}
              name="hostname"
              render={({ field }) => (
                <Row
                  label={t("hostname")}
                  hint={t("hostnameHint")}
                  required
                  error={validationMessage(
                    tv,
                    form.formState.errors.hostname?.message,
                  )}
                >
                  <FormControl>
                    <Input
                      placeholder="server.example.com"
                      className="font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={!canManage}
                      {...field}
                    />
                  </FormControl>
                </Row>
              )}
            />
  
            <FormField
              control={form.control}
              name="timezone"
              render={({ field }) => (
                <Row label={t("timezone")} hint={t("timezoneHint")}>
                  <FormControl>
                    <TimezoneField
                      value={field.value}
                      onChange={field.onChange}
                      disabled={!canManage}
                      groups={timezones}
                    />
                  </FormControl>
                </Row>
              )}
            />
  
            <FormField
              control={form.control}
              name="ntp"
              render={({ field }) => (
                <Row
                  toggle
                  wide
                  label={t("ntp")}
                  hint={
                    general?.clock_synchronized === false && general?.ntp
                      ? t("clockDriftHint")
                      : t("ntpHint")
                  }
                >
                  <div className="flex items-center gap-2">
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        readOnly={!canManage}
                        disabled={!canManage}
                      />
                    </FormControl>
                    {general?.clock_synchronized === false && general?.ntp ? (
                      <Badge variant="warning" className="gap-1 font-normal">
                        <TriangleAlert className="size-3" />
                        {t("clockDrift")}
                      </Badge>
                    ) : null}
                  </div>
                </Row>
              )}
            />
          </Section>
        </form>
      </Form>
      <ConfirmDialog
        open={zoneChange !== null}
        onOpenChange={(open) => {
          if (!open) setZoneChange(null);
        }}
        icon={Clock}
        tone="warning"
        title={t("timezoneConfirm.title")}
        description={t("timezoneConfirm.body", { zone: zoneChange?.timezone ?? "" })}
        cancelLabel={t("timezoneConfirm.cancel")}
        confirmLabel={t("timezoneConfirm.submit")}
        pending={saving}
        onConfirm={confirmZoneChange}
      />
    </DisabledReasonProvider>
  );
}
