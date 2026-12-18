export const magicLogin = (code) => globalThis.__adminApi.magicLogin(code);
export const enableCentral = () => globalThis.__adminApi.enableCentral();
export const disableCentral = () => globalThis.__adminApi.disableCentral();
export const updateActivityRetention = (months) => globalThis.__adminApi.updateActivityRetention(months);
