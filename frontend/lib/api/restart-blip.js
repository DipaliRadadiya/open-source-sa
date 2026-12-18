// A bare 503 during restart means the request didn't reach the panel.
const FRAMEWORK_UNAVAILABLE = /^service unavailable\.?$/i;

export const RESTART_RETRY_MS = 3000;

export const RETRY_RESTART = { retryRestart: true };

export function isRestartBlip(error) {
  if (error?.response?.status !== 503) return false;
  const message = error.response.data?.message;
  const trimmed = typeof message === "string" ? message.trim() : "";
  return !trimmed || FRAMEWORK_UNAVAILABLE.test(trimmed);
}

// PHP restarts can briefly cause nginx to return 502 or 504 on reads.
export const GATEWAY_BACKOFFS_MS = [1000, 2000, 3000];

const GATEWAY_STATUSES = new Set([502, 504]);

export function isGatewayBlip(error) {
  return GATEWAY_STATUSES.has(error?.response?.status) || isRestartBlip(error);
}

// Read a clone so the caller can still consume the response body.
export async function isGatewayResponse(res) {
  if (GATEWAY_STATUSES.has(res.status)) return true;
  if (res.status !== 503) return false;
  let message = "";
  try {
    message = (await res.clone().json())?.message ?? "";
  } catch {
    // nginx may return an HTML error page.
  }
  return isRestartBlip({ response: { status: 503, data: { message } } });
}
