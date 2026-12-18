export async function createCronjob(...args) {
  return globalThis.__cronApi.createCronjob(...args);
}

export async function updateCronjob(...args) {
  return globalThis.__cronApi.updateCronjob(...args);
}
