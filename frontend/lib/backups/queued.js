export function newestBackupId(backups = []) {
  return backups.reduce((max, backup) => {
    const id = Number(backup?.id);
    return Number.isFinite(id) && id > max ? id : max;
  }, 0);
}

export function isBackupQueued(backups, queuedAfter) {
  if (queuedAfter === null || queuedAfter === undefined) return false;
  return newestBackupId(backups) <= queuedAfter;
}

export function readQueuedBackup(key) {
  try {
    const marker = JSON.parse(window.sessionStorage.getItem(key));
    if (Number.isSafeInteger(marker?.after) && marker.after >= 0 && Number.isFinite(marker.at) && marker.at <= Date.now()) {
      return { key, after: marker.after, at: marker.at };
    }
  } catch {
    // Storage may be blocked or contain a stale value.
  }
  return null;
}

export function writeQueuedBackup(key, marker) {
  try {
    if (marker) window.sessionStorage.setItem(key, JSON.stringify({ after: marker.after, at: marker.at }));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Keep tracking the current run in memory when storage is blocked.
  }
}

export function queuedApplications(backups = [], started = {}) {
  const newest = new Map();
  for (const backup of backups) {
    const app = Number(backup?.application_id);
    const id = Number(backup?.id);
    if (!Number.isFinite(app) || !Number.isFinite(id)) continue;
    if (id > (newest.get(app) ?? 0)) newest.set(app, id);
  }

  return Object.keys(started).filter((app) => (newest.get(Number(app)) ?? 0) <= started[app]);
}
