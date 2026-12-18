import { PER_PAGE_COOKIE } from "@/lib/schemas/list";

export async function cookies() {
  return new Map([[PER_PAGE_COOKIE, { value: globalThis.__backupsServer.perPage }]]);
}

export async function getAllApplications() {
  return { applications: [] };
}

export async function read(path, schema, { searchParams }) {
  const server = globalThis.__backupsServer;
  server.request = { path, searchParams };
  return { data: schema.parse(server.response ?? {}), failed: false };
}
