// A missing catalog means availability is unknown, not that the PHP tool is unavailable.
export function toolInstallable(siteTypes, type) {
  if (!Array.isArray(siteTypes) || siteTypes.length === 0) return null;
  const entry = siteTypes.find((siteType) => siteType.name === type);
  return Boolean(entry) && entry.available !== false;
}

export function toolsInstallable(siteTypes) {
  return {
    phpmyadmin: toolInstallable(siteTypes, "phpmyadmin"),
    adminer: toolInstallable(siteTypes, "adminer"),
  };
}
