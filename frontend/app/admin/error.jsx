"use client";

import { useTranslations } from "next-intl";
import { FailurePanel } from "@/components/ui/failure-panel";
import { RetryButton } from "@/components/ui/retry-button";
import { RateLimitedCard } from "@/components/sections/rate-limited";
import { isRateLimited } from "@/lib/api/rate-limited";

export default function AdminError({ error, reset }) {
  const t = useTranslations("errors");

  if (isRateLimited(error)) {
    return (
      <div className="mx-auto max-w-md py-16">
        <RateLimitedCard error={error} reset={reset} />
      </div>
    );
  }

  return (
    <FailurePanel
      className="justify-center py-16"
      title={t("title")}
      description={t("description")}
      detail={error?.digest}
      action={<RetryButton reset={reset} />}
    />
  );
}
