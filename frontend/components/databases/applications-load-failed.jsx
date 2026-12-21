import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function ApplicationsLoadFailed({ onRetry }) {
  const t = useTranslations("common.applicationContext");
  return (
    <p role="alert" className="flex flex-wrap items-center gap-x-2 text-sm text-destructive">
      {t("loadFailed")}
      <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={onRetry}>
        {t("retry")}
      </Button>
    </p>
  );
}
