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
