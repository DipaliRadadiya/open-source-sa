const RATE_LIMIT_DIGEST = /^RATE_LIMITED(?::(\d+))?$/;

export class RateLimitedError extends Error {
  constructor(source, response) {
    super(`${source} responded 429`);
    this.name = "RateLimitedError";
    // Only the digest survives a production Server Component error boundary.
    const seconds = Number(response?.headers?.get?.("retry-after"));
    this.digest = Number.isSafeInteger(seconds) && seconds > 0 ? `RATE_LIMITED:${seconds}` : "RATE_LIMITED";
  }
}

export function isRateLimited(error) {
  return error instanceof RateLimitedError || error?.name === "RateLimitedError" || RATE_LIMIT_DIGEST.test(error?.digest);
}

export function rateLimitRetryAfter(error) {
  return Number(RATE_LIMIT_DIGEST.exec(error?.digest)?.[1]) || null;
}
