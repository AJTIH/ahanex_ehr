// Date helpers for the BIS fetch. Plain module (no "@/" alias, no `server-only`) — shared by the web app and worker/.
//
// Two kinds of time are in play and are kept apart:
//   - SOURCE-local times (hospital time, Asia/Kolkata) written as naive "YYYY-MM-DD HH:MM:SS" strings. These
//     are the windows asked of Oracle, so no timezone conversion can shift a day boundary.
//   - UTC instants (JS Date) for when a run was requested/started/finished.
// Assumption (open-questions.md B9): Oracle DATE values are hospital-local time.

export const SOURCE_TIME_ZONE = "Asia/Kolkata";

const pad = (n) => String(n).padStart(2, "0");

function parts(date) {
  const out = {};
  for (const p of new Intl.DateTimeFormat("en-GB", {
    timeZone: SOURCE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)) {
    out[p.type] = p.value;
  }
  return out;
}

// "YYYY-MM-DD" in hospital time.
export function sourceDate(date = new Date()) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

// "HH:MM" in hospital time.
export function sourceHourMinute(date = new Date()) {
  const p = parts(date);
  return `${p.hour}:${p.minute}`;
}

// "YYYY-MM-DD HH:MM:SS" in hospital time.
export function sourceDateTime(date = new Date()) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

// Naive string <-> a Date used only for calendar arithmetic (treated as UTC, never displayed).
function parseNaive(value) {
  return new Date(`${value.replace(" ", "T")}Z`);
}

function formatNaive(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

export function startOfDay(dateString) {
  return `${dateString.slice(0, 10)} 00:00:00`;
}

export function addDays(value, days) {
  const date = parseNaive(value.length === 10 ? `${value} 00:00:00` : value);
  date.setUTCDate(date.getUTCDate() + days);
  return value.length === 10 ? formatNaive(date).slice(0, 10) : formatNaive(date);
}

// Splits [from, to) into day-sized windows so a fetch never pulls more than a day at once.
export function dayChunks(from, to) {
  const chunks = [];
  let current = from;
  while (current < to) {
    const nextMidnight = addDays(startOfDay(current), 1);
    const end = nextMidnight < to ? nextMidnight : to;
    chunks.push([current, end]);
    current = end;
  }
  return chunks;
}

// The window the nightly job fetches: from `recheckDays + 1` days before today's midnight up to today's
// midnight (i.e. yesterday plus a recheck of the days before it, to catch backdated corrections).
export function nightlyWindow(todayDate, recheckDays) {
  const to = startOfDay(todayDate);
  return { from: addDays(to, -(1 + recheckDays)), to };
}
