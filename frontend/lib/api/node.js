import { api } from "@/lib/api/client";
import { RETRY_RESTART } from "@/lib/api/restart-blip";
import { installedNodeVersions } from "@/lib/node/installed-node-versions";
import { nodeGroupSchema } from "@/lib/schemas/node";

export async function loadInstalledNodeVersions() {
  const { data } = await api.get("/node");
  return installedNodeVersions(nodeGroupSchema.parse(data?.node));
}

export function setDefaultNodeVersion(version) {
  return api.put("/node/default", { default: version });
}

export function installNodeVersion(version) {
  return api.post("/node/versions", { version }, RETRY_RESTART);
}

export function removeNodeVersion(version) {
  return api.delete(`/node/versions/${encodeURIComponent(version)}`);
}

export function updateNodeNpm(version) {
  return api.post(`/node/versions/${encodeURIComponent(version)}/npm`);
}
