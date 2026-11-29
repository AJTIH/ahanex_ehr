// Pure rules for sessions and doctor schedules. No database, no framework.
//
// Weekdays are numbered 1 = Monday ... 7 = Sunday. A session is { id, name, startTime, endTime } with "HH:MM" or "HH:MM:SS" times.
// A schedule cell is { weekday, sessionId, mode: "OFF" | "TOKEN" | "SLOT", value } where value is the maximum tokens (TOKEN) or the
// length of one appointment in minutes (SLOT).

export const WEEKDAYS = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
  { value: 7, label: "Sunday", short: "Sun" },
];

export const MAX_TOKENS_LIMIT = 500;
export const MIN_SLOT_MINUTES = 5;
export const MAX_SLOT_MINUTES = 240;

// "09:00:00" -> "09:00"
export const hhmm = (time) => String(time ?? "").slice(0, 5);

// "09:30" -> 570 (minutes after midnight)
export function minutesOf(time) {
  const [h, m] = hhmm(time).split(":").map(Number);
  return h * 60 + m;
}

// 570 -> "09:30"
export function timeOf(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export const sessionLengthMinutes = (session) => minutesOf(session.endTime) - minutesOf(session.startTime);

// The weekday (1 = Monday ... 7 = Sunday) of a "YYYY-MM-DD" date. The date is read as a plain calendar date (UTC), so the server's own
// time zone never shifts it.
export function weekdayOf(isoDate) {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return day === 0 ? 7 : day;
}

// The appointment times of a SLOT session: from the session start in steps of `slotMinutes`, none that would end after the session ends.
// [{ start: "09:00", end: "09:10" }, ...]
export function slotsFor(session, slotMinutes) {
  const slots = [];
  const end = minutesOf(session.endTime);
  for (let t = minutesOf(session.startTime); t + slotMinutes <= end; t += slotMinutes) slots.push({ start: timeOf(t), end: timeOf(t + slotMinutes) });
  return slots;
}

// Why a schedule cell cannot be saved, or null when it can.
export function cellProblem(cell, session) {
  if (cell.mode === "OFF") return null;
  const value = Number(cell.value);
  if (!Number.isInteger(value)) return "Enter a whole number.";
  if (cell.mode === "TOKEN") {
    if (value < 1 || value > MAX_TOKENS_LIMIT) return `Tokens must be between 1 and ${MAX_TOKENS_LIMIT}.`;
    return null;
  }
  if (value < MIN_SLOT_MINUTES || value > MAX_SLOT_MINUTES) return `A slot must be between ${MIN_SLOT_MINUTES} and ${MAX_SLOT_MINUTES} minutes.`;
  if (session && value > sessionLengthMinutes(session)) return `A slot of ${value} minutes does not fit in the ${session.name} session.`;
  return null;
}

// A session name becomes its short code: capital letters and digits, at most 10, made unique among `taken` with a number.
export function sessionCodeFor(name, taken = []) {
  const base = String(name ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "SESSION";
  const used = new Set(taken.map((c) => String(c).toUpperCase()));
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base.slice(0, 10 - String(n).length)}${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return base;
}
