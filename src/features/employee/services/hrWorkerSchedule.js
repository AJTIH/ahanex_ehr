// Pure scheduling rule for the daily HR worker (no imports: unit-tested on its own). Hospital time = Asia/Kolkata.

const DEFAULT_TIME = "00:30";
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// "YYYY-MM-DD" and "HH:MM" of an instant on the hospital clock.
function hospitalClock(now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

// True when the hospital clock has reached workerTime ("HH:MM") and the last run was not today: a worker back after downtime runs at once, once.
export function isDailyRunDue({ now, workerTime, lastRunDate }) {
  const at = typeof workerTime === "string" && TIME_PATTERN.test(workerTime) ? workerTime : DEFAULT_TIME;
  const clock = hospitalClock(now);
  return clock.time >= at && lastRunDate !== clock.date;
}
