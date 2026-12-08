export function riskyExposure({ port, portTo, action = "allow", source, riskyPorts = [] }) {
  if (action !== "allow") return null;
  if (source && String(source).trim()) return null;
  if (!riskyPorts.length) return null;

  const a = Number(port);
  if (!Number.isFinite(a)) return null;
  const b = portTo != null && portTo !== "" && Number.isFinite(Number(portTo)) ? Number(portTo) : a;
  const low = Math.min(a, b);
  const high = Math.max(a, b);

  // The matching entries: each carries its own reason (a database is not an SMTP server).
  const hit = riskyPorts.filter((entry) => entry.port >= low && entry.port <= high);

  return hit.length ? hit : null;
}
