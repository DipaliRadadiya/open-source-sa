// Failed jobs are terminal and must not keep polling alive.
export function isInFlight(status) {
  return status === "installing" || status === "removing";
}

export function anyInFlight(rows = []) {
  return rows.some((row) => isInFlight(row?.status));
}

export const RUNTIME_POLL_MS = 4000;
export const RUNTIME_POLL_STOP_MS = 15 * 60 * 1000;
