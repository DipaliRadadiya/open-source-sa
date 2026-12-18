import { useTranslations } from "next-intl";
import { Hourglass } from "lucide-react";
import { RetryButton } from "@/components/ui/retry-button";
import { FailureScreen } from "@/components/sections/failure-screen";
import { rateLimitRetryAfter } from "@/lib/api/rate-limited";

export function RateLimitedCard({ error, reset }) {
  const t = useTranslations("errors.rateLimited");
  const seconds = rateLimitRetryAfter(error);

  return (
    <FailureScreen
      icon={Hourglass}
      tone="muted"
      title={t("title")}
      body={seconds ? t("bodyWithRetry", { seconds }) : t("body")}
      action={<RetryButton reset={reset} />}
    />
  );
}

export function RateLimited({ error }) {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="w-full max-w-md">
        <RateLimitedCard error={error} />
      </div>
    </div>
  );
}
