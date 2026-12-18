// Use synthetic credentials only.
export const getContainerSecrets = (id) => globalThis.__firstRunApi.secrets(id);
export const acknowledgeContainerSecrets = (id) => globalThis.__firstRunApi.acknowledge(id);
