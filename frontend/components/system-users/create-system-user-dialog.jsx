import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ChevronDown, Loader2, Sparkles, UserRoundPlus } from "lucide-react";
import { createSystemUserSchema, DEFAULT_SHELL } from "@/lib/schemas/system-user";
import { createSystemUser, getShellCatalog } from "@/lib/api/system-users";
import { generatePassword } from "@/lib/applications/generate-password";
import { handleValidationError } from "@/lib/api/handle-validation-error";
import { scrollToFirstError } from "@/lib/forms/scroll-to-first-error";
import { cn } from "@/lib/utils";
import { offeredShells } from "@/lib/system-users/offered-shells";
import { useRefresh } from "@/hooks/use-refresh";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CopyablePasswordInput } from "@/components/system-users/copyable-password-input";
import { ShellOption } from "@/components/system-users/shell-option";
import { FormModal } from "@/components/ui/form-modal";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
} from "@/components/ui/form";

export function CreateSystemUserDialog({ open, onOpenChange, onCreated, initialShells = [], sshEnforced }) {
  const [shells, setShells] = useState(initialShells);
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    getShellCatalog()
      .then((list) => {
        if (!cancelled) setShells(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const t = useTranslations("systemUsers");
  const { refreshThen } = useRefresh();
  const [moreOpen, setMoreOpen] = useState(false);
  // Adding a key enables SSH unless the user has already set the switch.
  const [sshTouched, setSshTouched] = useState(false);

  const form = useForm({
    resolver: zodResolver(createSystemUserSchema),
    defaultValues: {
      username: "",
      public_key: "",
      shell: DEFAULT_SHELL,
      sudo: false,
      ssh_access: false,
      password: "",
    },
  });

  // Putting the password in defaultValues would reuse it after every reset.
  useEffect(() => {
    if (!open) return;
    form.setValue("password", generatePassword());
    // Rerunning while open would overwrite a typed password.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function onSubmit(values) {
    if (values.ssh_access) {
      const chosen = shells.find((entry) => entry.value === (values.shell || DEFAULT_SHELL));
      if (chosen?.allows_login === false) {
        form.setError("ssh_access", {
          message: t("sshNeedsLoginShell", { shell: chosen.title }),
        });
        scrollToFirstError();
        return;
      }
    }

    const payload = { username: values.username };
    if (values.public_key?.trim()) payload.public_key = values.public_key.trim();
    if (values.shell && values.shell !== DEFAULT_SHELL) payload.shell = values.shell;
    if (values.sudo) payload.sudo = true;
    if (values.ssh_access) payload.ssh_access = true;
    if (values.password) payload.password = values.password;
    try {
      const { data } = await createSystemUser(payload);
      await new Promise((resolve) => refreshThen(resolve));
      toast.success(t("toast.created"));
      onCreated?.(data?.system_user ?? data?.user ?? null);
      // Closing programmatically skips Radix's onOpenChange.
      handleOpenChange(false);
    } catch (error) {
      handleValidationError(error, form, { fallback: t("toast.createFailed") });
    }
  }

  const isSubmitting = form.formState.isSubmitting;

  const [sudoOn, chosenShell, typedKey, sshOn] = useWatch({
    control: form.control,
    name: ["sudo", "shell", "public_key", "ssh_access"],
  });
  const chosenShellEntry = shells.find((entry) => entry.value === (chosenShell || DEFAULT_SHELL));
  const sshViaSudo = sudoOn && chosenShellEntry?.allows_login !== false;
  const noLoginShell = chosenShellEntry?.allows_login === false;
  useEffect(() => {
    if (noLoginShell && form.getValues("ssh_access")) {
      form.setValue("ssh_access", false, { shouldDirty: true });
      form.clearErrors("ssh_access");
    }
  }, [noLoginShell, form]);

  function syncSshWithKey(value) {
    if (sshTouched || noLoginShell) return;
    form.setValue("ssh_access", value.trim() !== "", { shouldDirty: true });
  }
  const hasKey = Boolean(typedKey?.trim());
  const keyLogin = sshViaSudo || (sshOn && !noLoginShell);

  function handleOpenChange(next) {
    if (!next) {
      form.reset();
      setMoreOpen(false);
      setSshTouched(false);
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
        icon={UserRoundPlus}
        title={t("create.title")}
        description={t("create.subtitle")}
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
              {isSubmitting ? t("saving") : t("create.submit")}
            </Button>
          </>
        }
      >
        <FormField
          control={form.control}
          name="username"
          render={({ field }) => (
            <FormItem>
              <FormLabel required>{t("create.username")}</FormLabel>
              <FormControl>
                <Input
                  placeholder={t("create.usernamePlaceholder")}
                  autoComplete="off"
                  className="font-mono"
                  {...field}
                />
              </FormControl>
              <FormMessage field={t('create.username')} />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem className="relative">
              <FormLabel hint={t("create.passwordHint")}>{t("create.password")}</FormLabel>
              <FormControl>
                <CopyablePasswordInput
                  copyLabel={t("detail.copy")}
                  autoComplete="new-password"
                  placeholder={t("create.passwordPlaceholder")}
                  {...field}
                />
              </FormControl>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="absolute top-0 right-0 h-auto p-0 text-xs"
                onClick={() =>
                  form.setValue("password", generatePassword(), {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              >
                <Sparkles className="size-3" />
                {t("create.generate")}
              </Button>
              <FormMessage field={t('create.password')} />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="public_key"
          render={({ field }) => (
            <FormItem>
              <FormLabel hint={t("create.publicKeyHint")}>{t("create.publicKey")}</FormLabel>
              <FormControl>
                <Textarea
                  rows={3}
                  placeholder={t("create.publicKeyPlaceholder")}
                  // iOS zooms on focus when the font is smaller than 16px.
                  className="font-mono"
                  {...field}
                  onChange={(event) => {
                    field.onChange(event);
                    syncSshWithKey(event.target.value);
                  }}
                />
              </FormControl>
              {hasKey ? (
                <p className={cn("text-xs", keyLogin ? "text-muted-foreground" : "text-warning")}>
                  {keyLogin
                    ? t("create.keyLoginOn")
                    : sshEnforced === false && !noLoginShell
                      ? t("sshNotEnforced.body")
                      : t("create.keyLoginOff")}
                </p>
              ) : null}
              <FormMessage field={t('create.publicKey')} />
            </FormItem>
          )}
        />

        <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="-ml-2">
              {t("create.more")}
              <ChevronDown className={cn("size-3.5 transition-transform", moreOpen && "rotate-180")} />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="-mx-1 overflow-hidden px-1 data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
            <div className="mt-3 space-y-4">
              <FormField
                control={form.control}
                name="shell"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("create.shell")}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger className="w-full text-xs">
                          <SelectValue>
                            {shells.find((entry) => entry.value === field.value)?.title ??
                              field.value}
                          </SelectValue>
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent className="max-w-(--radix-select-trigger-width)">
                        {(shells.length
                          ? offeredShells(shells, field.value)
                          : [{ value: DEFAULT_SHELL, title: DEFAULT_SHELL }]
                        ).map((shell) => (
                          <SelectItem key={shell.value} value={shell.value}>
                            <ShellOption shell={shell} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {chosenShellEntry?.description ? (
                      <FormDescription>{chosenShellEntry.description}</FormDescription>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                )}
              />

              {[
                { name: "sudo", label: t("create.sudo"), hint: t("create.sudoHint") },
                {
                  name: "ssh_access",
                  label: t("create.sshAccess"),
                  hint: noLoginShell
                    ? t("sshNeedsLoginShell", { shell: chosenShellEntry.title })
                    : sshViaSudo
                      ? t("sshViaSudo")
                      : t("create.sshAccessHint"),
                  locked: sshViaSudo || noLoginShell,
                  lockedValue: !noLoginShell,
                },
              ].map((toggle) => (
                <FormField
                  key={toggle.name}
                  control={form.control}
                  name={toggle.name}
                  render={({ field }) => (
                    <FormItem>
                      <label
                        className={cn(
                          "flex items-center justify-between gap-4 rounded-lg border p-3",
                          toggle.locked ? "cursor-not-allowed" : "cursor-pointer",
                        )}
                      >
                        <div className="space-y-0.5">
                          <span className="block text-sm font-medium">{toggle.label}</span>
                          <span className="block text-xs text-muted-foreground">{toggle.hint}</span>
                        </div>
                        <div className="flex h-5 shrink-0 items-center">
                          <FormControl>
                            <Switch
                              checked={toggle.locked ? toggle.lockedValue : field.value}
                              disabled={toggle.locked}
                              disabledReason={toggle.locked ? toggle.hint : undefined}
                              onCheckedChange={(value) => {
                                if (toggle.name === "ssh_access") setSshTouched(true);
                                field.onChange(value);
                              }}
                              aria-label={toggle.label}
                            />
                          </FormControl>
                        </div>
                      </label>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}

            </div>
          </CollapsibleContent>
        </Collapsible>
      </FormModal>
    </Form>
  );
}
