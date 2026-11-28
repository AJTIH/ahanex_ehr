// Display helpers for the BIS data-fetch page. Instants (UTC ISO strings) are shown in hospital time (IST).
const stamp = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const stampWithSeconds = new Intl.DateTimeFormat("en-IN", { timeStyle: "medium", timeZone: "Asia/Kolkata" });

export function formatInstant(iso) {
  return iso ? stamp.format(new Date(iso)) : "—";
}

export function formatLogTime(iso) {
  return iso ? stampWithSeconds.format(new Date(iso)) : "";
}

export function formatDuration(startIso, endIso) {
  if (!startIso) return "—";
  const seconds = Math.max(0, Math.round(((endIso ? new Date(endIso) : new Date()) - new Date(startIso)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function formatCount(value) {
  return value == null ? "—" : new Intl.NumberFormat("en-IN").format(value);
}
