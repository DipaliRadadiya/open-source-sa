import { read } from "@/lib/api/read";
import { webConfigResponseSchema, webConfigRevisionsResponseSchema } from "@/lib/schemas/web-config";

export async function getWebConfig(id) {
  const result = await read(`/applications/${id}/web-config`, webConfigResponseSchema);
  return { config: result.data?.web_config ?? null, failed: result.failed, status: result.status, failure: result.failure, message: result.message, debug: result.debug };
}

export async function getWebConfigRevisions(id) {
  const result = await read(`/applications/${id}/web-config/revisions`, webConfigRevisionsResponseSchema);
  return { revisions: result.data?.revisions ?? [], failed: result.failed, status: result.status, failure: result.failure, message: result.message, debug: result.debug };
}
