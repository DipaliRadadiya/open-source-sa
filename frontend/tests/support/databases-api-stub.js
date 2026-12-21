export { adminerSso, closeRemoteAccess, createDatabase, phpmyadminSso } from "./database-actions-api-stub";
export { setRootPassword } from "./root-password-api-stub";
export { getEngines, installEngine, testConnection, updateConnection } from "./engine-pick-api-stub";

const request = (name) => (...args) => globalThis.__databaseActionsApi[name](...args);

export const createExport = request("createExport");
export const deleteExport = request("deleteExport");
export const getExports = request("getExports");
export const getLiveMetrics = request("getLiveMetrics");
export const deleteImport = request("deleteImport");
export const getImports = request("getImports");
export const startImport = request("startImport");
export const uploadAndStartImport = request("uploadAndStartImport");
export const updateDatabaseUser = request("updateDatabaseUser");
export const lockApplicationRoot = request("lockApplicationRoot");
export const getConnections = request("getConnections");
export const attachDatabase = request("attachDatabase");
export const deleteDatabase = request("deleteDatabase");
export const adoptDatabases = request("adoptDatabases");
