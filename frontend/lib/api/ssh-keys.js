import { api } from "@/lib/api/client";

export function listSshKeys() {
  return api.get("/ssh-keys");
}

export function deploySshKey({ name, public_key, system_user_ids }) {
  return api.post("/ssh-keys/deploy", { name, public_key, system_user_ids });
}

export function generateSshKey({ name, system_user_ids, type, passphrase }) {
  return api.post("/ssh-keys/generate", {
    name,
    ...(system_user_ids?.length ? { system_user_ids } : {}),
    type,
    ...(passphrase ? { passphrase } : {}),
  });
}

export function removeSshKey({ fingerprint, system_user_ids }) {
  return api.delete("/ssh-keys", { data: { fingerprint, ...(system_user_ids ? { system_user_ids } : {}) } });
}
