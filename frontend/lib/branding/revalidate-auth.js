import { createHash, timingSafeEqual } from "node:crypto";

export const REVALIDATE_SECRET_HEADER = "x-branding-revalidate-secret";
export const MIN_SECRET_LENGTH = 32;

// The proxy also connects over loopback, so the shared secret is still required.
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const digest = (value) => createHash("sha256").update(value).digest();

function isDirectLocalCall(headers) {
  if (headers.get("x-real-ip") !== null || headers.get("forwarded") !== null) return false;
  const forwardedFor = headers.get("x-forwarded-for");
  return forwardedFor === null || LOOPBACK.has(forwardedFor.trim());
}

export function isAuthorizedRevalidate(headers, secret) {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) return false;
  if (!isDirectLocalCall(headers)) return false;

  const given = headers.get(REVALIDATE_SECRET_HEADER);
  if (!given) return false;

  return timingSafeEqual(digest(given), digest(secret));
}
