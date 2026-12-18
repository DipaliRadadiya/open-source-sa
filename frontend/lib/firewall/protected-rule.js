// Protected ports may be opened but not closed here.
export function protectedReasonFor({ rule, canManage, labels, turningOff = true } = {}) {
  if (!canManage) return labels?.noPermission ?? null;
  if (!rule?.protected) return null;
  return turningOff ? (labels?.protectedReason ?? null) : null;
}
