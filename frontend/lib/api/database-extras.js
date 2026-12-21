import { api } from "@/lib/api/client";
import { applicationsResponseSchema, siteTypesResponseSchema } from "@/lib/schemas/application";
import { databasesResponseSchema, enginesResponseSchema } from "@/lib/schemas/database";
import { countByApplication } from "@/lib/backups/database-availability";

const PAGE = 100;

async function list(path, schema, params) {
  const { data } = await api.get(path, { params });
  return schema.parse(data);
}

// One application list answers both the picker and which database tools are installed.
export async function loadApplicationsAndTools() {
  const { applications, meta } = await list("/applications", applicationsResponseSchema, { per_page: PAGE });
  const complete = (meta?.total ?? applications.length) <= applications.length;
  const sitesOf = async (type) =>
    complete
      ? applications.filter((application) => application.site_type === type && application.status === "active")
      : (
          await list("/applications", applicationsResponseSchema, {
            "filter[site_type]": type,
            "filter[status]": "active",
            per_page: PAGE,
          })
        ).applications;
  const [phpmyadmin, adminer] = await Promise.all([sitesOf("phpmyadmin"), sitesOf("adminer")]);
  return { applications, phpmyadmin, adminer };
}

export async function loadSiteTypes() {
  return (await list("/site-types", siteTypesResponseSchema)).site_types;
}

export async function loadEngines() {
  return (await list("/databases/engines", enginesResponseSchema)).engines;
}

export async function loadDatabaseCounts() {
  const { databases, meta } = await list("/databases", databasesResponseSchema, { "filter[attached]": 1, per_page: PAGE });
  return { counts: countByApplication(databases), known: (meta?.total ?? databases.length) <= databases.length };
}
