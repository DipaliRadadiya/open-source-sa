import { isDeployIncomplete } from "@/lib/applications/code-on-disk";
import { hasBeenDeployed } from "@/lib/applications/settled";

// A failed first deploy can leave code on disk without ever reaching active status.
export function deployFailure(application) {
  const status = application?.status;
  const settled = status === "active" || (status === "failed" && hasBeenDeployed(application));
  const incomplete = isDeployIncomplete(application);
  return {
    failed: settled && (Boolean(application?.failed_step) || incomplete),
    incomplete,
    reason: application?.failed_reason_title ?? null,
  };
}
