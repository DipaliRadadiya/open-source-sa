import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { CopyButton } from "@/components/ui/copy-button";

// Dots with the copy button inside the same field, as in the password inputs.
export function PasswordReveal({ password, className }) {
  const t = useTranslations("systemUsers.detail");

  if (!password) {
    return <span className="text-muted-foreground">{t("passwordNotSet")}</span>;
  }

  return (
    <div className={cn("inline-flex max-w-full min-w-0 items-center rounded-md bg-muted ps-2.5 pe-0.5", className)}>
      <code className="min-w-0 truncate py-1 font-mono text-sm" aria-hidden>
        {"•".repeat(Math.min(password.length, 10))}
      </code>
      <CopyButton value={password} label={t("copy")} className="size-7 shrink-0" />
    </div>
  );
}
