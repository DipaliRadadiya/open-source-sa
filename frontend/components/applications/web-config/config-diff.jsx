"use client";

import { useMemo } from "react";
import { EditorView } from "@uiw/react-codemirror";
import { unifiedMergeView } from "@codemirror/merge";
import { CodeEditor } from "@/components/applications/files/code-editor";

// Removed lines red, added lines green, in the console palette.
const diffTheme = EditorView.theme({
  ".cm-changedLine": { backgroundColor: "color-mix(in oklch, var(--console-success) 14%, transparent)" },
  ".cm-changedText": { backgroundColor: "color-mix(in oklch, var(--console-success) 30%, transparent)" },
  ".cm-deletedChunk": { backgroundColor: "color-mix(in oklch, var(--console-error) 14%, transparent)" },
  ".cm-deletedChunk .cm-deletedText, .cm-deletedChunk del": { backgroundColor: "color-mix(in oklch, var(--console-error) 30%, transparent)", textDecoration: "none" },
  ".cm-changeGutter": { width: "3px" },
  ".cm-changedLineGutter": { backgroundColor: "var(--console-success)" },
  ".cm-deletedLineGutter": { backgroundColor: "var(--console-error)" },
  ".cm-collapsedLines": { color: "var(--console-muted)", backgroundColor: "transparent", background: "none", padding: "4px 12px" },
});

export function ConfigDiff({ filename, original, value }) {
  const extensions = useMemo(
    () => [unifiedMergeView({ original, mergeControls: false, highlightChanges: true, gutter: true, syntaxHighlightDeletions: true, collapseUnchanged: { margin: 3, minSize: 6 } }), diffTheme],
    [original],
  );
  return <CodeEditor filename={filename} value={value} readOnly extraExtensions={extensions} className="h-full" />;
}
