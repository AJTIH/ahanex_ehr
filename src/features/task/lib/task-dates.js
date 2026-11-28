// Pure date helpers for the Task screens. Dates are ISO "YYYY-MM-DD" strings (a day, no time),
// handled in UTC so a server render and a client render always agree.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_MS = 86_400_000;

export const toDate = (iso) => new Date(`${iso}T00:00:00Z`);
export const toIso = (date) => date.toISOString().slice(0, 10);
export const addDays = (iso, days) => toIso(new Date(toDate(iso).getTime() + days * DAY_MS));
export const diffDays = (fromIso, toIsoDate) => Math.round((toDate(toIsoDate).getTime() - toDate(fromIso).getTime()) / DAY_MS);

// "12 Nov"
export function formatDay(iso) {
  if (!iso) return "";
  const date = toDate(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

// "12 Nov 2026"
export function formatFullDay(iso) {
  if (!iso) return "";
  return `${formatDay(iso)} ${toDate(iso).getUTCFullYear()}`;
}

// "12 – 20 Nov" style range, or a single day.
export function formatRange(startIso, endIso) {
  if (!startIso || startIso === endIso) return formatDay(endIso ?? startIso);
  return `${formatDay(startIso)} – ${formatDay(endIso)}`;
}

// Friendly due label relative to `today`: Today / Tomorrow / Yesterday / weekday within the week / "12 Nov".
export function dueLabel(iso, today) {
  if (!iso) return "No date";
  const delta = diffDays(today, iso);
  if (delta === 0) return "Today";
  if (delta === 1) return "Tomorrow";
  if (delta === -1) return "Yesterday";
  if (delta > 1 && delta < 7) return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][toDate(iso).getUTCDay()];
  return formatDay(iso);
}

// "overdue" | "today" | "soon" (within 3 days) | "later" — decides the colour of a due date.
export function dueTone(iso, today, done = false) {
  if (!iso || done) return "later";
  const delta = diffDays(today, iso);
  if (delta < 0) return "overdue";
  if (delta === 0) return "today";
  if (delta <= 3) return "soon";
  return "later";
}

export const DUE_TONE_CLASS = {
  overdue: "text-destructive",
  today: "text-chart-2",
  soon: "text-foreground",
  later: "text-muted-foreground",
};

// Monday-first month grid: an array of weeks, each 7 ISO dates, covering the whole month.
export function monthGrid(year, monthIndex) {
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const offset = (first.getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(toIso(first), -offset);
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const weekCount = Math.ceil((offset + daysInMonth) / 7);
  return Array.from({length: weekCount}, (_, week) => Array.from({length: 7}, (_, day) => addDays(start, week * 7 + day)));
}

// Monday of the week containing `iso`.
export function startOfWeek(iso) {
  const day = (toDate(iso).getUTCDay() + 6) % 7;
  return addDays(iso, -day);
}

export function minutesLabel(minutes) {
  if (!minutes) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return `${hours}h ${String(rest).padStart(2, "0")}m`;
}
