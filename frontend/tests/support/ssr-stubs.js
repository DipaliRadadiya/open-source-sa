// Node tests run without a Next.js request context.
export async function cookies() {
  return { get: () => undefined, toString: () => "session=fixture" };
}
export async function serverLocale() {
  return "en";
}
export async function getApplication() {
  return { application: null };
}
export async function signedOutPath() {
  return "/login";
}
export function redirect(path) {
  throw new Error(`redirect ${path}`);
}
