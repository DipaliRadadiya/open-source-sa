// Linked databases can't have a backup schedule separate from their application.
const WITH_DATABASE = ["full", "database"];

export function appBackupCoverage(read) {
  if (!read || read.failed) return "unknown";
  if (!read.target) return "none";
  return WITH_DATABASE.includes(read.target.type) ? "included" : "filesOnly";
}
