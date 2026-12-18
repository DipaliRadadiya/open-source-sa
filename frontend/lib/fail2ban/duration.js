export function humanDuration(t, seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n % 86400 === 0) return t("settings.humanDays", { count: n / 86400 });
  if (n % 3600 === 0) return t("settings.humanHours", { count: n / 3600 });
  if (n % 60 === 0) return t("settings.humanMinutes", { count: n / 60 });
  return t("settings.humanSeconds", { count: n });
}
