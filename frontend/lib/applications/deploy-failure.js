import { isDeployIncomplete } from "@/lib/applications/code-on-disk";
import { hasBeenDeployed } from "@/lib/applications/settled";

/**
 * Did the last deploy of a git application fail, with its code already on disk?
 *
 * A first deploy that fails leaves the application `failed`, not `active`, yet the page shows the
 * deployed layout (the code is on disk), so a check on `active` alone hid the failure on the
 * Deploy cards: only "Not fully deployed" and no step, reason or build log.
 */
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
