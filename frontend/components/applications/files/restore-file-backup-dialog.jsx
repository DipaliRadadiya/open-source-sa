import { restoreFileContent } from "@/lib/api/files";
import { RestoreVersionDialog } from "@/components/backups/restore-version-dialog";
import { KEPT_FILE_COPIES } from "@/lib/applications/kept-copies";

export function RestoreFileBackupDialog({ appId, path, onRestored, ...props }) {
  return (
    <RestoreVersionDialog
      {...props}
      keptCount={KEPT_FILE_COPIES}
      namespace="applications.files"
      safetyCopyId="file-restore-safety-copy"
      nameOnHover
      restore={({ backup, safetyCopy }) => restoreFileContent(appId, path, backup, { safetyCopy })}
      onRestored={() => onRestored?.()}
    />
  );
}
