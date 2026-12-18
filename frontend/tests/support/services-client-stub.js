export const api = {
  put: (...args) => globalThis.__servicesApi.put(...args),
  get: (...args) => globalThis.__servicesApi.get(...args),
  post: async () => ({ status: 200, data: {} }),
};
