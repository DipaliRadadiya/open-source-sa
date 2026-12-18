export const api = {
  post: (...args) => globalThis.__domainsApi.post(...args),
  delete: (...args) => globalThis.__domainsApi.delete(...args),
  put: (...args) => globalThis.__domainsApi.put(...args),
};
