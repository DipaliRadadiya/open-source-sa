import { IntlProvider } from "use-intl";
import { useForm } from "react-hook-form";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Form } from "@/components/ui/form";
import { BackupCard } from "@/components/applications/backup-card";
import { CommandField } from "@/components/cron-jobs/command-field";

export function BackupCardHarness({ messages, application }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <BackupCard applicationId={application.id} target={null} backups={[]} canManage application={application} databases={[]} href="/backups" />
      </TooltipProvider>
    </IntlProvider>
  );
}

export function CommandFieldHarness({ messages, presets, applications = [] }) {
  const form = useForm({ defaultValues: { command: "" } });
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <Form {...form}>
          <CommandField form={form} presets={presets} applications={applications} />
        </Form>
      </TooltipProvider>
    </IntlProvider>
  );
}
