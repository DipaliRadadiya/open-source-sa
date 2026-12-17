function canView(item) {
  return item?.level === "application" && Boolean(item.permissions?.view || item.permissions?.manage);
}

export function firstAllowedScreen(catalog) {
  const item = (catalog ?? []).find((entry) => canView(entry) && typeof entry.url === "string");
  return item ? item.url : null;
}

// Krishna, 17 Dec, as on Central: "Applications" (view) opens every application's overview;
// its sections still need their own permissions.
export function canOpenApplication(catalog, { serverView = false } = {}) {
  if (serverView) return true;
  if (catalog === null || catalog === undefined) return true;
  return catalog.some((entry) => canView(entry) && typeof entry.url === "string");
}
