/**
 * Can this server install phpMyAdmin / Adminer? Both are PHP applications, so a server without PHP
 * (a MERN stack) lists their site types as unavailable, and an "Install" button would only lead to
 * a greyed-out card on the Create application page.
 *
 * null when the catalogue was not loaded: unknown, so the button stays as it was.
 */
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
