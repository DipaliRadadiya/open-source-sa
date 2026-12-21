export * from "./next-navigation-stub";
export { redirect } from "./ssr-stubs";

export const fixture = {};

// This unrelated async Server Component has no rows in the viewer fixtures.
export const ProtectionCard = () => null;

export async function getPermissions(level = "server") {
  return fixture.permissions.filter((entry) => entry.level === level);
}

export async function read(path, schema, options) {
  const params = new URLSearchParams(options?.searchParams ?? {});
  fixture.reads?.push(`${path}${params.size ? `?${decodeURIComponent(params)}` : ""}`);
  const data = await fixture.responses[path];
  return { data, failed: !data };
}

export const serverFetch = async () => new Response("{}", { status: 500 });
