// The attendance lock of a roster month. Month M locks on `lockDay` of month M+1 at `lockTime`, Asia/Kolkata (UTC+05:30, no
// daylight saving). A lock day past the length of month M+1 means that month's last day. Computed, never stored; pure.
import { addMonths } from "@/features/leave-balance/rules/dates";

const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;

// -> the UTC instant (Date) at which `periodMonth` ("YYYY-MM-01") locks.
export function lockInstant(periodMonth, { lockDay, lockTime }) {
  const next = addMonths(periodMonth, 1); // the 1st of the following month
  const [year, month] = next.split("-").map(Number);
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Math.max(Math.trunc(Number(lockDay)) || 1, 1), length);
  const [hours, minutes] = String(lockTime).split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hours, minutes) - IST_OFFSET_MS);
}

export function isLocked(periodMonth, now, settings) {
  return now.getTime() >= lockInstant(periodMonth, settings).getTime();
}
