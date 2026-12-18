import * as defaults from "./deploy-api-stub.js";

export * from "./deploy-api-stub.js";
export const requests = { ...defaults };

export const deployApplication = (...args) => requests.deployApplication(...args);
export const fetchDeployment = (...args) => requests.fetchDeployment(...args);
export const getBranches = (...args) => requests.getBranches(...args);
export const updateWebhook = (...args) => requests.updateWebhook(...args);
