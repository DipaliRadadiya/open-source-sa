// A linked database is only backed up when its application's backups include databases: a
// "files only" schedule, or none at all, leaves it out, and the database can't have its own.
const WITH_DATABASE = ["full", "database"];

export function appBackupCoverage(read) {
  if (!read || read.failed) return "unknown";
  if (!read.target) return "none";
  return WITH_DATABASE.includes(read.target.type) ? "included" : "filesOnly";
}
