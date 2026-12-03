import { api } from "@/lib/api/client";

const base = (appId) => `/applications/${appId}/web-config`;
// Byte-exact: the backend keeps the final newline, so the text goes as typed.
const body = (files) => ({ files: files.map(({ path, contents }) => ({ path, contents })) });

export const getWebConfig = (appId, { signal } = {}) => api.get(base(appId), { signal });
export const testWebConfig = (appId, files) => api.post(`${base(appId)}/test`, body(files));
export const saveWebConfig = (appId, files) => api.put(base(appId), body(files));
export const resetWebConfig = (appId) => api.post(`${base(appId)}/reset`);
export const getWebConfigRevision = (appId, revisionId) => api.get(`${base(appId)}/revisions/${revisionId}`);
export const restoreWebConfigRevision = (appId, revisionId) => api.post(`${base(appId)}/revisions/${revisionId}/restore`);
export const deleteWebConfigRevision = (appId, revisionId) => api.delete(`${base(appId)}/revisions/${revisionId}`);
