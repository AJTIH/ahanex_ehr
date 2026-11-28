// Display text of the duty roster screens. Pure: no I/O, safe in client components.

export const STATUS_LABEL = Object.freeze({ NONE: "Not started", DRAFT: "Draft", PUBLISHED: "Published" });
export const WEEKDAY_SHORT = Object.freeze(["S", "M", "T", "W", "T", "F", "S"]);
export const WEEKDAY_LONG = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

// "2027-03-01" -> "March 2027"
export const monthLabel = (monthIso) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${monthIso.slice(0, 7)}-01T00:00:00Z`));

// A UTC instant as campus time: "1 Apr, 18:00" (Asia/Kolkata).
export const lockText = (isoInstant) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(isoInstant));

// "2027-03-05" -> "5 Mar 2027"
export const dayText = (iso) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

// The month before / after `monthText` ("2027-03" -> "2027-02" / "2027-04").
export function shiftMonthText(monthText, delta) {
  const [year, month] = monthText.split("-").map(Number);
  const total = year * 12 + (month - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

// Theme-token classes of a duty code by its kind (work shift, weekly off, other off).
export const KIND_CLASS = Object.freeze({
  WORK: "bg-secondary text-secondary-foreground",
  WEEKLY_OFF: "bg-muted text-muted-foreground",
  OTHER_OFF: "bg-accent text-accent-foreground",
});

// Colour of a day, in the header and in every cell of the column (theme tokens only). Two kinds, nothing else:
//   "holiday"  a day of OUR holiday calendar (Settings -> HRM -> Holidays, for the department's organization): day.holiday is its name;
//   "weekoff"  every Sunday and the second Saturday of the month (the 8th to the 14th), by the calendar alone.
// A holiday wins over a weekoff. This is colour only: it never decides who works, and the roster still takes any duty code on these days.
export function secondSaturday(day) {
  const dayOfMonth = Number(day.date.slice(8));
  return day.weekday === 6 && dayOfMonth >= 8 && dayOfMonth <= 14;
}
export function weekOffLabel(day) {
  return day.weekday === 0 ? "Sunday" : secondSaturday(day) ? "Second Saturday" : null;
}
export function dayTone(day) {
  if (day.holiday) return "holiday";
  return weekOffLabel(day) ? "weekoff" : null;
}
export const TONE_HEAD = Object.freeze({ weekoff: "bg-destructive/10 text-destructive", holiday: "bg-warning/20 text-foreground" });
export const TONE_CELL = Object.freeze({ weekoff: "bg-destructive/5", holiday: "bg-warning/10" });

// The lines of a cell tooltip: who, which day (with Sunday / Second Saturday / the holiday name), what is planned, and why a cell cannot be edited.
export function cellTipLines({ empNo, fullName, day, shift, code, pending, reason }) {
  const note = day.holiday ? ` · Holiday: ${day.holiday}` : weekOffLabel(day) ? ` · ${weekOffLabel(day)}` : "";
  const dayLine = `${WEEKDAY_LONG[day.weekday]}, ${dayText(day.date)}${note}`;
  const times = shift?.startTime && shift?.endTime ? ` (${shift.startTime}–${shift.endTime})` : "";
  const duty = code ? `${code}${shift ? ` — ${shift.name}${times}` : ""}${pending ? " · unsaved" : ""}` : pending ? "Cleared · unsaved" : "No duty planned";
  return [`Emp No ${empNo} · ${fullName}`, dayLine, duty, ...(reason ? [reason] : [])];
}

// What a duty code's kind is called in lists: a plain duty has no label; the two kinds of off day do.
export const KIND_LABEL = Object.freeze({ WORK: "", WEEKLY_OFF: "Week off", OTHER_OFF: "Night / other off" });
export const shiftOptionText = (shift) => `${shift.code} — ${shift.name}${KIND_LABEL[shift.kind] ? ` · ${KIND_LABEL[shift.kind]}` : ""}`;

// The outline of a planned duty takes the colour of its day's column (same tokens as TONE_HEAD / TONE_CELL); an ordinary day is neutral.
export const TONE_OUTLINE = Object.freeze({ weekoff: "border-destructive/60", holiday: "border-warning" });
export const PLAN_OUTLINE_NEUTRAL = "border-foreground/25";
