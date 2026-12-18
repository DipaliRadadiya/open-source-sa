export { createCronjob, updateCronjob } from "./cronjobs-api-stub.js";
export const deleteCronjob = (...args) => globalThis.__cronApi.deleteCronjob(...args);
export const setCronjobActive = (...args) => globalThis.__cronApi.setCronjobActive(...args);
export const runCronjob = (...args) => globalThis.__cronApi.runCronjob(...args);
export const getCronjobRuns = (...args) => globalThis.__cronApi.getCronjobRuns(...args);
export const switchApplicationCronjobsPhp = (...args) => globalThis.__cronApi.switchApplicationCronjobsPhp(...args);
