export { redirect } from "./ssr-stubs";
export * from "./next-navigation-stub";

export const getPermissions = async () => globalThis.__databasePage.permissions;
export const rememberedPerPage = async () => 10;

export async function read(path, schema, options) {
  const params = new URLSearchParams(options?.searchParams ?? {});
  const url = `${path}${params.size ? `?${decodeURIComponent(params)}` : ""}`;
  globalThis.__databasePage.reads.push(url);
  const data = globalThis.__databasePage.responses[path];
  return { data, failed: !data, status: data ? 200 : 500 };
}

export function notFound() {
  throw new Error("not found");
}

export const cookies = async () => ({ get: () => undefined, toString: () => "" });

export const perPageFrom = async (value) => Number(value) || 10;

export async function readOr(path, schema, fallback, options) {
  const { data, failed } = await read(path, schema, options);
  return failed ? fallback : data;
}

export async function serverFetch(path) {
  const { data, failed } = await read(path);
  return new Response(JSON.stringify(data ?? {}), { status: failed ? 500 : 200 });
}
