// Deterministic date-time text for Client Components ("27 Oct 2026, 9:00 AM", campus time zone).
// Intl's dateStyle/timeStyle output differs between Node's and the browser's locale data (e.g. "at 9:00 AM" vs
// ", 9:00 am"), which breaks hydration. Only numeric parts are taken from Intl; the wording is fixed here.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const p = Object.fromEntries(partsFormat.formatToParts(date).map((x) => [x.type, x.value]));
  const hour24 = Number(p.hour) % 24;
  const hour12 = hour24 % 12 || 12;
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year}, ${hour12}:${p.minute} ${hour24 < 12 ? "AM" : "PM"}`;
}
