export * from "./docker-api-stub.js";

const call = (method) => (...args) => globalThis.__dockerApi[method](...args);

export const saveContainerCompose = call("saveCompose");
export const createDockerDatabase = call("createDatabase");
export const getDockerDatabaseCredentials = call("databaseCredentials");
export const deleteDockerDatabase = call("deleteDatabase");
export const createDockerNetwork = call("createNetwork");
export const deleteDockerNetwork = call("deleteNetwork");
export const createDockerVolume = call("createVolume");
export const deleteDockerVolume = call("deleteVolume");
