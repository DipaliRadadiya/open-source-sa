"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { getApplicationStatus, getContainerRedeploy } from "@/lib/api/applications";
import { containerRedeployFailure } from "@/lib/applications/settled";
import { usePoll } from "@/hooks/use-poll";

const POLL_MS = 5000;
const LIMIT_MS = 30 * 60 * 1000;

export function ApplicationStatusWatcher({ id, status, redeploy = null }) {
  const router = useRouter();
  const t = useTranslations("applications.redeploy");
  const tc = useTranslations("applications.container");
  const inFlight = status === "pending" || status === "provisioning";
  const redeployId = redeploy?.in_flight ? redeploy.id : null;

  // Polls the status alone and refreshes once, on a change — not every tick.
  usePoll(
    async () => {
      const next = await getApplicationStatus(id);
      if (next && next !== status) {
        router.refresh();
        return false;
      }
    },
    { enabled: inFlight, every: POLL_MS, limitMs: LIMIT_MS, resetKey: status },
  );

  usePoll(
    async () => {
      const next = await getContainerRedeploy(id);
      if (next?.in_flight) return;
      router.refresh();
      if (next?.id !== redeployId) return false;
      if (next.status === "failed") {
        toast.error(containerRedeployFailure(next, tc("pullFailed")) ?? t("failed"), {
          description: next.reference ? t("reference", { reference: next.reference }) : undefined,
        });
      } else {
        toast.success(t("succeeded"));
      }
      return false;
    },
    { enabled: redeployId != null, every: POLL_MS, limitMs: LIMIT_MS, resetKey: redeployId },
  );

  return null;
}
