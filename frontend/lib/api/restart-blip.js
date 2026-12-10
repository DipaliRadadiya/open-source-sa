// A bare 503 while nginx/PHP-FPM restarts after an install never reached the panel, so one retry is safe.
const FRAMEWORK_UNAVAILABLE = /^service unavailable\.?$/i;

export const RESTART_RETRY_MS = 3000;

export const RETRY_RESTART = { retryRestart: true };

export function isRestartBlip(error) {
  if (error?.response?.status !== 503) return false;
  const message = error.response.data?.message;
  const trimmed = typeof message === "string" ? message.trim() : "";
  return !trimmed || FRAMEWORK_UNAVAILABLE.test(trimmed);
}

// Ubuntu's automatic updates restart PHP for about a second at a time, and nginx answers 502 (or
// 504) meanwhile. Reads are safe to repeat, so they wait it out instead of showing an error.
export const GATEWAY_BACKOFFS_MS = [1000, 2000, 3000];

const GATEWAY_STATUSES = new Set([502, 504]);

export function isGatewayBlip(error) {
  return GATEWAY_STATUSES.has(error?.response?.status) || isRestartBlip(error);
}

// The same test for a fetch() Response, whose body has to be read from a clone.
export async function isGatewayResponse(res) {
  if (GATEWAY_STATUSES.has(res.status)) return true;
  if (res.status !== 503) return false;
  let message = "";
  try {
    message = (await res.clone().json())?.message ?? "";
  } catch {
    // not JSON: nginx's own page
  }
  return isRestartBlip({ response: { status: 503, data: { message } } });
}
