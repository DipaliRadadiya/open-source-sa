// The test and component bundle load separate copies of this stub, so they share globalThis.
globalThis.__fail2banSaved = globalThis.__fail2banSaved ?? [];

export async function saveApplicationFail2ban(id, draft, options) {
  globalThis.__fail2banSaved.push({ id, ...draft, options });
  return { data: {} };
}
export async function deleteApplicationFail2ban() {
  return { data: {} };
}
