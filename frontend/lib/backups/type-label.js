import { BACKUP_TYPES } from "../schemas/backup.js";

export const BACKUP_FILTER_TYPES = [...BACKUP_TYPES, "volumes_config", "volumes", "config"];

export function backupTypeOptions(t) {
  return BACKUP_FILTER_TYPES.map((value) => ({ value, label: t(`types.${value}`) }));
}

export function backupTypeLabel(backup, t) {
  if (backup?.type === "full" && backup?.has_database === false) return t("types.filesystem");
  return backup?.type_title ?? backup?.type ?? "";
}
