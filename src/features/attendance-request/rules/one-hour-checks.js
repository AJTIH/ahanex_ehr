import { lockInstant, monthName } from "@/features/leave-application/rules/leave-checks";
import { ONE_HOUR_HEAD_KIND, ONE_HOUR_KIND, PERMITTED_MINUTES, REASON_MAX, REASON_MIN } from "@/features/attendance-request/constants/request-constants";
import { countFor } from "@/features/attendance-request/rules/employee-year";

// The policy checks of a one-hour permission request (HR Policy - TMC Draft 2, "One hour permission"), pure: no database, no clock (`today`, an India date, and
// `nowMs` are passed in). Every number comes from `settings`. The permitted hour is the LAST hour of that day's shift. See design-hrm-attendance-requests.md.

const pad = (n) => String(n).padStart(2, "0");
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const clockText = (minutes) => `${pad(Math.floor((((minutes % 1440) + 1440) % 1440) / 60))}:${pad((((minutes % 1440) + 1440) % 1440) % 60)}`;
const amPm = (hhmm) => {
  const minutes = minutesOf(hhmm);
  const hours = Math.floor(minutes / 60);
  return `${hours % 12 === 0 ? 12 : hours % 12}:${pad(minutes % 60)} ${hours < 12 ? "AM" : "PM"}`;
};

// The approval kind a one-hour permission is sent as: a head of department's own request cannot go to their own incharge (a subordinate) or to themself, so it has its own kind.
export const chooseOneHourKind = (isHead) => (isHead ? ONE_HOUR_HEAD_KIND : ONE_HOUR_KIND);

// The permitted hour of a shift that ends at `endTime` (HH:MM, India time; `crossesMidnight` = it ends the next day): { from, to } as HH:MM, and `fromMinutes`, the
// minutes after midnight of the shift date at which it begins (1440 or more is never returned for `from`: a shift ending at 00:30 next day permits from 23:30).
export function permittedHour(endTime, crossesMidnight = false) {
  const endMinutes = minutesOf(endTime) + (crossesMidnight ? 1440 : 0);
  const fromMinutes = endMinutes - PERMITTED_MINUTES;
  return { from: clockText(fromMinutes), to: clockText(endMinutes), fromMinutes };
}

// input:
//   today, nowMs   the India date and the instant now
//   date           the day asked for
//   dayKind        what the published duty plan says about that day: 'WORK' | 'WEEKLY_OFF' | 'OTHER_OFF' | 'HOLIDAY' | 'NONE'
//   shift          { endTime, crossesMidnight } of the work shift, or null
//   hasLeave       approved or waiting leave on that day
//   reason, joinedOn
//   live           the employee's permissions that are waiting or approved: [{ date }] (the employee year and the calendar month of `date`)
//   settings       { perYear, perMonth, lockDay, lockTime }
// -> { errors: [{ code, message }], nth, monthNth, period, shiftEnd, permittedFrom, permittedTo }
export function planOneHour(input) {
  const { today, nowMs, date, dayKind, shift, hasLeave, reason, joinedOn, live, settings } = input;
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  const { nth, monthNth, period } = countFor({ joinedOn, date, live });
  const hour = shift ? permittedHour(shift.endTime, shift.crossesMidnight) : null;

  if (date < joinedOn) fail("BEFORE_JOINING", "You had not joined on this day.");
  else if (date < today) fail("PAST_DAY", "A one-hour permission needs approval before the day; it cannot be asked for a day that has passed.");
  else if (dayKind === "HOLIDAY") fail("HOLIDAY", "This day is a holiday, so there is no hour to take.");
  else if (dayKind === "WEEKLY_OFF" || dayKind === "OTHER_OFF") fail("DAY_OFF", "This is your day off, so there is no hour to take.");
  else if (dayKind !== "WORK" || !shift) fail("NO_SHIFT", "No work shift is published for this day, so there is no hour to take.");
  else if (hasLeave) fail("HAS_LEAVE", "You have leave on this day.");
  else if (date === today && nowMs >= Date.parse(`${date}T00:00:00+05:30`) + hour.fromMinutes * 60_000) {
    fail("HOUR_BEGUN", `The permitted hour (${amPm(hour.from)} to ${amPm(hour.to)}) has already begun, so it can no longer be asked for.`);
  }
  if (live.some((request) => request.date === date)) fail("ALREADY_ASKED", "There is already a permission for this day.");

  if (nowMs >= lockInstant(date, settings.lockDay, settings.lockTime)) fail("AFTER_LOCK", `Attendance for ${monthName(date)} is locked, so a permission cannot be asked for it now.`);

  if (settings.perYear < 1) fail("NOT_ALLOWED", "One-hour permissions are not allowed.");
  else if (nth > settings.perYear) fail("YEAR_LIMIT", `You have already used ${settings.perYear} of ${settings.perYear} one-hour permissions in this year of service (${dmy(period.from)} to ${dmy(period.to)}).`);
  if (settings.perMonth >= 1 && monthNth > settings.perMonth) fail("MONTH_LIMIT", `You already have ${settings.perMonth === 1 ? "a one-hour permission" : `${settings.perMonth} one-hour permissions`} in ${monthName(date)}; the limit is ${settings.perMonth} a month.`);

  const text = String(reason ?? "").trim();
  if (text.length < REASON_MIN) fail("REASON", `Enter the reason (at least ${REASON_MIN} characters).`);
  else if (text.length > REASON_MAX) fail("REASON", `Keep the reason to ${REASON_MAX} characters.`);

  return { errors, nth, monthNth, period, shiftEnd: hour ? clockText(minutesOf(shift.endTime)) : null, permittedFrom: hour?.from ?? null, permittedTo: hour?.to ?? null };
}
