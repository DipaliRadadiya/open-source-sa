import { createHash } from "node:crypto";

// A short fingerprint of the branding a page was rendered with, so an open tab can tell it changed.
export function brandingStamp(branding) {
  return createHash("sha256").update(JSON.stringify(branding ?? {})).digest("hex").slice(0, 16);
}
