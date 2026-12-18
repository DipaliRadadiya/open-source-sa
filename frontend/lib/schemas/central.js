import { z } from "zod";

export const centralStatusSchema = z
  .object({
    enabled: z.boolean().default(false),
    token: z.string().nullish(),
    connected: z.boolean().default(false),
    last_used_at: z.string().nullish(),
  })
  .passthrough();

export const centralStatusResponseSchema = z
  .object({ central: centralStatusSchema })
  .passthrough();

// central_token grants full admin access. Keep it out of logs, storage and URLs.
export const centralEnableResponseSchema = z
  .object({
    central_token: z.string(),
    message: z.string().nullish(),
  })
  .passthrough();
