// Stands in for lib/api/applications, lib/api/deployment and lib/api/git in the deploy-failure tests.
export async function deployApplication() {
  return { data: {} };
}
export async function fetchDeployment() {
  return { data: { deployment: globalThis.__deploymentLog } };
}
export async function relinkGitAccount() {
  return { data: {} };
}
export async function readApplication() {
  return { data: { application: globalThis.__polledApplication } };
}
export async function fetchLatestDeployment() {
  return { data: { latest: null } };
}
export async function getBranches() {
  return { data: { branches: [] } };
}
export async function updateApplicationRuntime() {
  return { data: {} };
}
export async function updateDeploySettings() {
  return { data: {} };
}
export async function updateWebhook() {
  return { data: {} };
}
