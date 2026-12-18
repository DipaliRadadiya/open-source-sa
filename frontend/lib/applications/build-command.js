// PHP and static sites may have no package.json, so npm ci can fail there.
const NODE_RENDERING = ["ssr", "csr"];

// undefined preserves the current command; an empty string clears it.
export function nextBuildCommand({ renderingType, packageManager, templates = {}, current = "" }) {
  const untouched = !current || Object.values(templates).includes(current);
  if (!untouched) return undefined;

  if (!NODE_RENDERING.includes(renderingType)) return current ? "" : undefined;

  const template = templates[packageManager];
  return template && template !== current ? template : undefined;
}
