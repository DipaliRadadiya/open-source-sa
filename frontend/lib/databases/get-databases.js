import { cache } from "react";
import { read } from "@/lib/api/read";
import {
  enginesResponseSchema,
  databasesResponseSchema,
  untrackedResponseSchema,
  connectionsResponseSchema,
} from "@/lib/schemas/database";
import { rememberedPerPage } from "@/lib/tables/remembered-per-page";
import { listQuery, EMPTY_LIST_META } from "@/lib/schemas/list";
import { countByApplication } from "@/lib/backups/database-availability";
import { remoteAccessStates } from "@/lib/databases/remote-access";
import { untrackedList } from "@/lib/databases/untracked";

export const getEngines = cache(async function getEngines() {
  const { data, failed, status, failure, message, debug } = await read(
    "/databases/engines",
    enginesResponseSchema,
  );
  return { engines: data?.engines ?? [], failed, status, failure, message, debug };
});

export const getDatabases = cache(async function getDatabases(query = "") {
  const { data, failed, status, failure, message, debug } = await read("/databases", databasesResponseSchema, {
    // Laravel accepts 0 and 1 for attached, not the strings "true" and "false".
    searchParams: listQuery(query, { filters: { engine: "engine", attached: "attached" }, defaultPerPage: await rememberedPerPage() }),
  });
  return { databases: data?.databases ?? [], meta: data?.meta ?? EMPTY_LIST_META, failed, status, failure, message, debug };
});

export const getApplicationDatabases = cache(async function getApplicationDatabases(applicationId) {
  const { data, failed } = await read("/databases", databasesResponseSchema, {
    searchParams: { "filter[application_id]": applicationId, per_page: 100 },
  });

  return { databases: data?.databases ?? [], failed };
});

export const getUnattachedDatabases = cache(async function getUnattachedDatabases() {
  const { data, failed } = await read("/databases", databasesResponseSchema, {
    searchParams: { "filter[attached]": 0, per_page: 100 },
  });

  return { databases: data?.databases ?? [], failed };
});

export const getDatabaseCounts = cache(async function getDatabaseCounts() {
  const { data, failed } = await read("/databases", databasesResponseSchema, {
    searchParams: { "filter[attached]": 1, per_page: 100 },
  });

  const databases = data?.databases ?? [];
  const total = data?.meta?.total ?? databases.length;

  return {
    counts: countByApplication(databases),
    known: !failed && total <= databases.length,
  };
});

export async function getUntracked(engines) {
  const { data } = await read("/databases/untracked", untrackedResponseSchema);
  return untrackedList(data?.untracked, engines);
}

export const getConnections = cache(async function getConnections() {
  const { data } = await read("/databases/connections", connectionsResponseSchema);
  return data?.connections ?? [];
});

// Asked apart from getEngines, because each engine has to be checked live.
export async function getRemoteAccess(engines) {
  const { data } = await read("/databases/engines", enginesResponseSchema, { searchParams: { include: "remote_access" } });
  return remoteAccessStates(data?.engines ?? engines);
}
