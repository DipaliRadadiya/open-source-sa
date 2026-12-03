import { z } from "zod";

export const webConfigFileSchema = z.object({
  path: z.string(),
  name: z.string(),
  kind: z.string().nullish(),
  kind_title: z.string().nullish(),
  contents: z.string(),
});

export const webConfigSchema = z.object({
  mode: z.enum(["managed", "custom"]).catch("managed"),
  web_server: z.string().nullish(),
  current_revision_id: z.number().nullish(),
  files: z.array(webConfigFileSchema).default([]),
  default_files: z.array(webConfigFileSchema).default([]),
});

export const webConfigResponseSchema = z.object({ web_config: webConfigSchema });

export const webConfigRevisionSchema = z.object({
  id: z.number(),
  source: z.string(),
  source_title: z.string().nullish(),
  mode: z.string().nullish(),
  current: z.boolean().default(false),
  restored_from_id: z.number().nullish(),
  web_server: z.string().nullish(),
  user: z.object({ id: z.number(), name: z.string().nullish() }).nullish(),
  file_names: z.array(z.string()).default([]),
  created_at: z.string().nullish(),
  created_at_human: z.string().nullish(),
  files: z.array(webConfigFileSchema).optional(),
});

export const webConfigRevisionsResponseSchema = z.object({ revisions: z.array(webConfigRevisionSchema).default([]) });
export const webConfigRevisionResponseSchema = z.object({ revision: webConfigRevisionSchema });
export const webConfigTestResponseSchema = z.object({ test: z.object({ ok: z.boolean(), output: z.string().nullish() }) });
