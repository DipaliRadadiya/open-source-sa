// Boolean("false") would be true.
export function toggleValue(value) {
  if (typeof value === "string") return !["", "0", "false"].includes(value.trim().toLowerCase());
  return Boolean(value);
}

// Select treats an empty string as a change.
export function declaredDefault(config) {
  if (config.default == null || config.default === "") return undefined;
  if (config.type === "toggle") return toggleValue(config.default);
  if (config.type === "number") return Number(config.default);
  return String(config.default);
}
