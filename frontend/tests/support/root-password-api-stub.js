export async function setRootPassword(engine, values) {
  (globalThis.__rootPasswordCalls ??= []).push({ engine, values });
  return globalThis.__rootPassword(engine, values);
}
