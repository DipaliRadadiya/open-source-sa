// Stands in for lib/api/databases in the engine-pick tests: nothing is installing, so no call is made.
export const getEngines = async () => ({ data: { data: [] } });
export const installEngine = async () => ({ data: {} });
export const updateConnection = async () => ({ data: {} });
export const testConnection = async () => ({ data: {} });
