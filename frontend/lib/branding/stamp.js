import { createHash } from "node:crypto";

// Open tabs use this fingerprint to detect branding changes.
export function brandingStamp(branding) {
  return createHash("sha256").update(JSON.stringify(branding ?? {})).digest("hex").slice(0, 16);
}
