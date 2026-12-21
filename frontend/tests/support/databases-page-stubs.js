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
