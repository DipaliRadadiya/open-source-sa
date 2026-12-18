import { IntlProvider } from "use-intl";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FilesRootProvider } from "@/components/applications/files/files-root-context";

export { api } from "@/lib/api/client";
export { ArchiveJobsBanner } from "@/components/applications/files/archive-jobs-banner";
export { BulkDialogs } from "@/components/applications/files/bulk-dialogs";
export { ExtractDialog } from "@/components/applications/files/extract-dialog";
export { FileEditorDialog } from "@/components/applications/files/file-editor-dialog";
export { FilesPanel } from "@/components/applications/files/files-panel";
export { FilesTable } from "@/components/applications/files/files-table";
export { UploadDialog } from "@/components/applications/files/upload-dialog";

export function FilesHarness({ children, messages, root = null }) {
  return (
    <IntlProvider locale="en" messages={messages} timeZone="UTC">
      <TooltipProvider>
        <FilesRootProvider value={root}>{children}</FilesRootProvider>
      </TooltipProvider>
    </IntlProvider>
  );
}
