export function workerKinds(presets = [], current = null) {
  const kinds = [];
  for (const preset of presets) {
    if (preset?.kind && !kinds.includes(preset.kind)) kinds.push(preset.kind);
  }
  if (current && !kinds.includes(current)) kinds.push(current);
  return kinds;
}

const MUTUALLY_EXCLUSIVE_KIND = { queue: "horizon", horizon: "queue" };

export function conflictingKind(kind, workers = []) {
  const other = MUTUALLY_EXCLUSIVE_KIND[kind];
  if (!other) return null;
  return workers.some((worker) => worker.kind === other) ? other : null;
}

// A preset worth offering as a starting point: the bare "custom" entry only clears the form, so a
// server whose only preset is that one (a Node app) has no template to pick.
export function workerStarters(presets = []) {
  return presets.filter((preset) => !(preset?.kind === "custom" && !preset?.command));
}
