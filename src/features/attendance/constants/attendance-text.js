// Display text of the attendance screens. Pure: no I/O, safe in client components.

const IST = "Asia/Kolkata";

// An ISO instant as India time: "25 Nov, 13:50". Empty for null.
export function istText(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: IST }).format(new Date(iso));
}

export const RUN_STATUS_LABEL = Object.freeze({ RUNNING: "Running", OK: "OK", FAILED: "Failed" });
export const RUN_TRIGGER_LABEL = Object.freeze({ SCHEDULE: "Scheduled", MANUAL: "Run now" });
