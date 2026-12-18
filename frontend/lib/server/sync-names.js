const ENGINES = { mariadb: "MariaDB", mysql: "MySQL", postgresql: "PostgreSQL", pgsql: "PostgreSQL", mongodb: "MongoDB" };

export function syncItemName(item) {
  const key = String(item?.resource_key ?? "");
  if (item?.resource_type === "database_user") {
    const m = /^([^:]+):(.+)@([^:]+):(.+)$/.exec(key);
    if (m) return { kind: "dbUser", user: m[2], database: m[4], detail: `${ENGINES[m[1]] ?? m[1]} · ${m[3]}` };
  }
  if (item?.resource_type === "ssh_key") {
    const m = /^([^:]+):(.+)$/.exec(key);
    if (m && !m[2].startsWith("unparsed:")) return { kind: "sshKey", user: m[1], detail: m[2] };
  }
  if (item?.resource_type === "cronjob" || item?.resource_type === "worker") {
    const i = key.indexOf(":");
    // The matching key can differ from the cron job's display name.
    const name = (typeof item?.evidence?.name === "string" && item.evidence.name) || key.slice(i + 1);
    if (i > 0) return { kind: item.resource_type, name, owner: key.slice(0, i) };
  }
  return null;
}
