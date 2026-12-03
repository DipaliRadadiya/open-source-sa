import { z } from "zod";

export const operationSchema = z.object({
  kind: z.string(),
  id: z.union([z.number(), z.string()]),
  state: z.string(),
  status: z.string().nullish(),
  subject: z
    .object({
      type: z.string(),
      id: z.union([z.number(), z.string()]).nullish(),
      name: z.string().nullish(),
    })
    .nullish(),
  step: z.string().nullish(),
  started_at: z.string().nullish(),
  finished_at: z.string().nullish(),
  finished_at_human: z.string().nullish(),
  // Only on a job waiting for the queue worker: its place in line (1 = next) and what holds the worker.
  queue_position: z.number().nullish(),
  waiting_for: z
    .object({
      kind: z.string(),
      subject: z
        .object({ type: z.string().nullish(), id: z.union([z.number(), z.string()]).nullish(), name: z.string().nullish() })
        .nullable(),
      started_at: z.string().nullish(),
    })
    .nullish(),
});

export const operationsResponseSchema = z.object({
  operations: z.array(operationSchema),
  meta: z.object({ running: z.number().default(0) }).partial().default({}),
});

export const isActive = (operation) => operation.state === "waiting" || operation.state === "running";
