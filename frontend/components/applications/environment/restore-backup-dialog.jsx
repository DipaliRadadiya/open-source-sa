import { restoreEnvironment } from "@/lib/api/environment";
import { RestoreVersionDialog } from "@/components/backups/restore-version-dialog";
import { KEPT_ENV_COPIES } from "@/lib/applications/kept-copies";

export function RestoreBackupDialog({ appId, requiresRestart = false, onRestored, ...props }) {
  return (
    <RestoreVersionDialog
      {...props}
      keptCount={KEPT_ENV_COPIES}
      namespace="applications.environment"
      safetyCopyId="env-restore-safety-copy"
      restartOption={requiresRestart}
      restartByDefault={requiresRestart}
      restore={(choice) => restoreEnvironment(appId, choice)}
      onRestored={(data) => onRestored?.(data?.environment ?? null)}
    />
  );
}
