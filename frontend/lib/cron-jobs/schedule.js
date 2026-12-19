const MACROS = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const FIELDS = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12, names: MONTH_NAMES, offset: 1 },
  { min: 0, max: 7, names: DAY_NAMES, offset: 0 },
];

function toNumber(token, field) {
  const lower = token.toLowerCase();
  const named = field.names?.indexOf(lower);
  if (named !== undefined && named >= 0) return named + field.offset;
  if (!/^\d+$/.test(token)) return NaN;
  return Number(token);
}

function parseField(text, field) {
  const values = new Set();
  for (const part of text.split(",")) {
    const [range, stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1 || (stepText !== undefined && !/^\d+$/.test(stepText))) return null;

    let from;
    let to;
    if (range === "*") {
      from = field.min;
      to = field.max;
    } else if (range.includes("-")) {
      const [a, b] = range.split("-");
      from = toNumber(a, field);
      to = toNumber(b, field);
    } else {
      from = toNumber(range, field);
      to = stepText === undefined ? from : field.max;
    }
    if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
    if (from < field.min || to > field.max || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return values;
}

export function parseCron(expression) {
  if (typeof expression !== "string") return null;
  const trimmed = expression.trim();
  const source = MACROS[trimmed.toLowerCase()] ?? trimmed;
  const parts = source.split(/\s+/);
  if (parts.length !== 5) return null;

  const sets = parts.map((text, i) => parseField(text, FIELDS[i]));
  if (sets.some((s) => !s || s.size === 0)) return null;

  const [minutes, hours, days, months, weekdaysRaw] = sets;
  const weekdays = new Set([...weekdaysRaw].map((d) => d % 7));
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    daysRestricted: parts[2] !== "*",
    weekdaysRestricted: parts[4] !== "*",
    minuteText: parts[0],
    hourText: parts[1],
  };
}

function dayMatches(cron, day, weekday) {
  const byDay = cron.days.has(day);
  const byWeekday = cron.weekdays.has(weekday);
  if (cron.daysRestricted && cron.weekdaysRestricted) return byDay || byWeekday;
  if (cron.daysRestricted) return byDay;
  if (cron.weekdaysRestricted) return byWeekday;
  return true;
}

export function wallClockNow(timeZone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)),
  );
}

// A wall time that the zone skips (the hour lost when clocks go forward) has no
// instant. Ubuntu's cron runs a job due in that gap as soon as the clock jumps,
// so move it to the first wall minute that exists after the gap.
function existingWallTime(wall, timeZone) {
  if (!timeZone) return wall;
  for (let i = 0; i <= 24 * 60; i++) {
    const candidate = wall + i * 60000;
    const epoch = wallToEpoch(candidate, timeZone);
    if (wallClockNow(timeZone, new Date(epoch)).getTime() === candidate) return candidate;
  }
  return wall;
}

// UTC fields represent wall time in the cron time zone, not a UTC instant.
// Pass `timeZone` to account for that zone's clock changes.
export function nextRuns(cron, from, count = 3, timeZone = null) {
  const runs = [];
  if (!cron) return runs;
  const t = new Date(from.getTime());
  t.setUTCSeconds(0, 0);
  t.setUTCMinutes(t.getUTCMinutes() + 1);

  const limit = from.getTime() + 5 * 366 * 24 * 3600 * 1000;
  while (runs.length < count && t.getTime() < limit) {
    if (!cron.months.has(t.getUTCMonth() + 1)) {
      t.setUTCMonth(t.getUTCMonth() + 1, 1);
      t.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(cron, t.getUTCDate(), t.getUTCDay())) {
      t.setUTCDate(t.getUTCDate() + 1);
      t.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!cron.hours.has(t.getUTCHours())) {
      t.setUTCHours(t.getUTCHours() + 1, 0, 0, 0);
      continue;
    }
    if (!cron.minutes.has(t.getUTCMinutes())) {
      t.setUTCMinutes(t.getUTCMinutes() + 1, 0, 0);
      continue;
    }
    // A repeated hour (clocks going back) is one wall time, so it is listed once,
    // matching cron, which doesn't run those jobs twice.
    const at = existingWallTime(t.getTime(), timeZone);
    if (runs.at(-1)?.getTime() !== at) runs.push(new Date(at));
    t.setUTCMinutes(t.getUTCMinutes() + 1, 0, 0);
  }
  return runs;
}

const sorted = (set) => [...set].sort((a, b) => a - b);
const isAll = (set, field) => set.size === field.max - field.min + 1;

function stepOf(text) {
  const m = /^\*\/(\d+)$/.exec(text);
  return m ? Number(m[1]) : null;
}

function contiguous(values) {
  return values.length > 1 && values.every((v, i) => i === 0 || v === values[i - 1] + 1);
}

export function describeCron(cron) {
  if (!cron) return null;
  const minutes = sorted(cron.minutes);
  const hours = sorted(cron.hours);
  const allHours = isAll(cron.hours, FIELDS[1]);

  let time = null;
  if (isAll(cron.minutes, FIELDS[0]) && allHours) time = { kind: "everyMinute" };
  else if (stepOf(cron.minuteText) && allHours) time = { kind: "everyMinutes", n: stepOf(cron.minuteText) };
  else if (minutes.length === 1 && allHours) time = { kind: "hourly", minute: minutes[0] };
  else if (minutes.length <= 12 && allHours) time = { kind: "hourlyAt", minutes };
  else if ((isAll(cron.minutes, FIELDS[0]) || stepOf(cron.minuteText)) && contiguous(hours)) {
    time = {
      kind: "everyBetween",
      n: stepOf(cron.minuteText) ?? 1,
      from: [hours[0], minutes[0]],
      to: [hours[hours.length - 1], minutes[minutes.length - 1]],
    };
  } else if (minutes.length === 1 && stepOf(cron.hourText) && stepOf(cron.hourText) > 1) {
    time = { kind: "everyHours", n: stepOf(cron.hourText), minute: minutes[0] };
  } else if (minutes.length * hours.length <= 6) {
    time = { kind: "at", times: hours.flatMap((h) => minutes.map((m) => [h, m])) };
  }

  const weekdays = sorted(cron.weekdays);
  return {
    time,
    days: cron.daysRestricted ? sorted(cron.days) : null,
    weekdays: cron.weekdaysRestricted ? weekdays : null,
    weekdayRange: cron.weekdaysRestricted && weekdays.length >= 3 && contiguous(weekdays) ? [weekdays[0], weekdays[weekdays.length - 1]] : null,
    months: isAll(cron.months, FIELDS[3]) ? null : sorted(cron.months),
  };
}

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

// Prefer the API's ISO time (it carries its offset, so it is exact even in
// the hour a DST change repeats); older panels only send the d-m-Y text,
// which is read on the job's own clock.
export function cronTimeToEpoch(iso, text, timeZone) {
  if (typeof iso === "string" && ISO_WITH_OFFSET.test(iso)) {
    const epoch = Date.parse(iso);
    if (Number.isFinite(epoch)) return epoch;
  }
  return serverTimeToEpoch(text, timeZone);
}

export function serverTimeToEpoch(text, timeZone) {
  const m = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(text ?? "");
  if (!m) return null;
  const wall = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
  return wallToEpoch(wall, timeZone);
}

function wallToEpoch(wall, timeZone) {
  let epoch = wall;
  for (let i = 0; i < 2; i++) epoch = wall - (wallClockNow(timeZone, new Date(epoch)).getTime() - epoch);
  return epoch;
}
