export function filesRoot(application) {
  const documentRoot = (application?.document_root ?? "").replace(/\/+$/, "");
  if (!documentRoot) return null;
  const webRoot = (application?.web_root ?? "").replace(/^\/+|\/+$/g, "");
  if (webRoot && !documentRoot.endsWith(`/${webRoot}`)) return null;
  const root = webRoot ? documentRoot.slice(0, -(webRoot.length + 1)) : documentRoot;
  return { root, webRoot };
}

// FileBrowser protects both Compose files and any directory containing them.
export function isPanelManagedPath(path, servingProfile, webRoot = "") {
  if (servingProfile !== "docker" || !path) return false;
  const folder = webRoot ? `${webRoot}/` : "";
  return folder.startsWith(`${path}/`) || path === `${folder}compose.yml` || path === `${folder}compose.panel.yml`;
}

export function serverPath(root, path = "") {
  if (!root) return path;
  return path ? `${root}/${path}` : root;
}
