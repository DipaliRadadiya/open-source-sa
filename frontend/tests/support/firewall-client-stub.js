export const api = {
  post: (...args) => globalThis.__firewallApi.post(...args),
  put: (...args) => globalThis.__firewallApi.put(...args),
};
