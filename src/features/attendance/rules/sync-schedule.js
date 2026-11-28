// When the punch worker should poll the ZK database. Pure: no clock except `nowMs`.
// 'MANUAL' when someone pressed "Run now" (it works even while the sync is switched off), 'SCHEDULE' when the sync is on and the interval has
// passed since the last run started (or it never ran), otherwise null.
export function isSyncDue({ enabled, intervalMinutes, lastStartedAtMs, runRequestedAt, nowMs }) {
  if (runRequestedAt) return "MANUAL";
  if (!enabled) return null;
  if (lastStartedAtMs === null || lastStartedAtMs === undefined) return "SCHEDULE";
  return nowMs - lastStartedAtMs >= intervalMinutes * 60_000 ? "SCHEDULE" : null;
}
