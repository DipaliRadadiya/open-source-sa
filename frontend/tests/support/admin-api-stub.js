export const magicLogin = (code) => globalThis.__adminApi.magicLogin(code);
export const enableCentral = () => globalThis.__adminApi.enableCentral();
export const disableCentral = () => globalThis.__adminApi.disableCentral();
export const updateActivityRetention = (months) => globalThis.__adminApi.updateActivityRetention(months);
export const fetchPanelUpdateState = () => globalThis.__adminApi.fetchPanelUpdateState();
export const refreshPanelUpdateState = () => globalThis.__adminApi.refreshPanelUpdateState();
export const startPanelUpdate = (options) => globalThis.__adminApi.startPanelUpdate(options);
export const fetchPanelUpdateRun = (id) => globalThis.__adminApi.fetchPanelUpdateRun(id);
