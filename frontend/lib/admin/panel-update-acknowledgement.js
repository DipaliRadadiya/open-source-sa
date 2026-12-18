const STORAGE_KEY = "panel-update-acknowledged-run";

export function acknowledgePanelUpdate(storage, runId) {
  if (!storage || runId == null) return;

  try {
    storage.setItem(STORAGE_KEY, String(runId));
  } catch {
    // With storage disabled, the update card can reappear on reload.
  }
}

export function isPanelUpdateAcknowledged(storage, runId) {
  if (!storage || runId == null) return false;

  try {
    return storage.getItem(STORAGE_KEY) === String(runId);
  } catch {
    return false;
  }
}
