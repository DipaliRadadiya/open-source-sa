import { useTranslations } from "next-intl";
import Link from "@/components/ui/app-link";
import { Button } from "@/components/ui/button";
import { Caution } from "@/components/ui/caution";

export function SshNotEnforced({ canOpenSecurity }) {
  const t = useTranslations("systemUsers.sshNotEnforced");
  return (
    <Caution
      size="md"
      action={canOpenSecurity ? (
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link href="/settings/security" prefetch={false}>{t("action")}</Link>
        </Button>
      ) : null}
    >
      <p>{t("body")}</p>
    </Caution>
  );
}
