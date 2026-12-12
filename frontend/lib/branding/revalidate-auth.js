import { createHash, timingSafeEqual } from "node:crypto";

export const REVALIDATE_SECRET_HEADER = "x-branding-revalidate-secret";
export const MIN_SECRET_LENGTH = 32;

// Next fills X-Forwarded-For with the caller's socket address when the request has none, so the
// backend's direct call to 127.0.0.1 arrives with exactly a loopback address. The web server in
// front appends the visitor's address and adds X-Real-IP. It also connects from 127.0.0.1, so the
// secret is the real lock; this keeps outside traffic away from the comparison.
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
