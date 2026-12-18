export const api = {
  get: (...args) => globalThis.__backupRequest("GET", ...args),
  post: (...args) => globalThis.__backupRequest("POST", ...args),
  put: (...args) => globalThis.__backupRequest("PUT", ...args),
  delete: (...args) => globalThis.__backupRequest("DELETE", ...args),
};
