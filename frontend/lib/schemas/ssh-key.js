import { z } from "zod";
import { publicKeyField } from "./system-user.js";

const userRef = z.object({ id: z.number(), username: z.string().nullish() });

// GET /ssh-keys — one row per key per system user. `public_key` arrives once the backend sends it.
export const sshKeyRowSchema = z
  .object({
    id: z.number(),
    name: z.string().nullish(),
    fingerprint: z.string(),
    type: z.string().nullish(),
    public_key: z.string().nullish(),
    system_user: userRef.nullish(),
    created_at: z.string().nullish(),
    created_at_human: z.string().nullish(),
  })
  .passthrough();

export const sshKeysResponseSchema = z.object({
  ssh_keys: z.array(sshKeyRowSchema).default([]),
});

export const sshKeyResultSchema = z
  .object({
    system_user: userRef,
    status: z.string(),
    ssh_key_id: z.number().nullish(),
    reference: z.string().nullish(),
    warnings: z.array(z.string()).default([]),
  })
  .passthrough();

export const deployResponseSchema = z.object({
  results: z.array(sshKeyResultSchema).default([]),
  warnings: z.array(z.string()).default([]),
});

export const generateResponseSchema = deployResponseSchema.extend({
  private_key: z.string().nullish(),
  public_key: z.string().nullish(),
  fingerprint: z.string().nullish(),
  type: z.string().nullish(),
});

export const GENERATE_TYPES = ["ed25519", "rsa"];

// Rows → one entry per key (fingerprint) with the users that have it. A key can carry a different
// name on each user, so the key's name is all of them joined.
export function groupSshKeys(rows) {
  const keys = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const user = row?.system_user;
    if (!row?.fingerprint || !user || user.id == null) continue;
    const keyName = row.name || row.fingerprint;
    const entry = keys.get(row.fingerprint) ?? {
      fingerprint: row.fingerprint,
      names: [],
      type: row.type ?? null,
      publicKey: row.public_key ?? null,
      addedAt: row.created_at ?? null,
      addedHuman: row.created_at_human ?? null,
      users: [],
    };
    if (!entry.publicKey && row.public_key) entry.publicKey = row.public_key;
    if (!entry.users.some((u) => u.id === user.id)) entry.users.push({ id: user.id, username: user.username ?? String(user.id), keyId: row.id, keyName });
    if (!entry.names.includes(keyName)) entry.names.push(keyName);
    keys.set(row.fingerprint, entry);
  }
  return [...keys.values()].map((entry) => ({ ...entry, name: entry.names.join(" / ") }));
}

// Generated private keys are saved under the OpenSSH default file name for their type.
export function privateKeyFileName(type) {
  return type === "rsa" ? "id_rsa" : "id_ed25519";
}

// "SHA256:" plus the first and last characters of the hash (they all start alike); the full one on hover.
export function shortFingerprint(value) {
  const text = String(value ?? "");
  const [kind, hash] = text.includes(":") ? text.split(/:(.*)/s) : ["", text];
  if (hash.length <= 16) return text;
  return `${kind ? `${kind}:` : ""}${hash.slice(0, 6)}…${hash.slice(-6)}`;
}

// The Add a key form: paste a public key, or have the server make a pair (API generate rules).
export const addSshKeyFormSchema = z
  .object({
    mode: z.enum(["paste", "generate"]),
    name: z.string().trim().min(1, "requiredField").max(255, "max255"),
    public_key: z.string().default(""),
    type: z.enum(GENERATE_TYPES).default("ed25519"),
    passphrase: z.string().max(1024, "max1024").default(""),
    // Required to add a pasted key; optional when generating (a pair can be made just to use elsewhere).
    system_user_ids: z.array(z.number()).default([]),
  })
  .superRefine((values, ctx) => {
    if (values.mode === "paste" && values.system_user_ids.length === 0) {
      ctx.addIssue({ code: "custom", path: ["system_user_ids"], message: "pickSystemUsers" });
    }
    if (values.mode === "paste") {
      const key = publicKeyField.safeParse(values.public_key);
      if (!values.public_key.trim()) ctx.addIssue({ code: "custom", path: ["public_key"], message: "requiredField" });
      else if (!key.success) ctx.addIssue({ code: "custom", path: ["public_key"], message: "sshKey" });
    }
    if (values.mode === "generate" && values.passphrase !== "" && values.passphrase.length < 8) {
      ctx.addIssue({ code: "custom", path: ["passphrase"], message: "min8" });
    }
  });

// How many keys each system user has: { [userId]: count }.
export function keyCountsByUser(rows) {
  const counts = {};
  for (const key of groupSshKeys(rows)) {
    for (const user of key.users) counts[user.id] = (counts[user.id] ?? 0) + 1;
  }
  return counts;
}
