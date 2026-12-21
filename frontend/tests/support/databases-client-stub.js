// Records every request the Databases screen makes from the browser.
export const api = { get: (path, options) => globalThis.__databaseClient(path, options?.params) };
