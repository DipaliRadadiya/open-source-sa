import { BACKUP_PERIODS } from "../schemas/backup.js";

// "Last N days" as the API's `filter[from]`: a bare date the API reads as a UTC
// day, so count back in UTC too.
export function since(period) {
  // Dates before year zero produce extended ISO strings the API can't parse.
  if (!BACKUP_PERIODS.includes(String(period))) return undefined;

  const from = new Date();
  from.setUTCDate(from.getUTCDate() - Number(period));
  return from.toISOString().slice(0, 10);
}
