import { regulariseDeadline } from "@/features/attendance/rules/unauthorised";
import { lockInstant, monthName } from "@/features/leave-application/rules/leave-checks";
import { MISSING, REASON_MAX, REASON_MIN, REGULARIZATION_KINDS } from "@/features/attendance-request/constants/request-constants";
import { countFor } from "@/features/attendance-request/rules/employee-year";

// The policy checks of a missed-punch regularisation request (HR Policy - TMC Draft 2, "Attendance punching" and "Attendance locking"), pure: no database, no
// clock (`today`, an India date, and `nowMs` are passed in). Every number comes from `settings`. See doc/plan/design-hrm-attendance-requests.md.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const dmy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

// Which approval chain the request goes through, from how many requests the employee has made in the employee year (`nth`, this one included) and in the calendar
// month (`monthNth`), and whether the employee is a head of department. Up to `level1Max`: HOD and HR; up to `level2Max`: HOD, HR, IT and SMO; more: and management.
// More than `monthMax` in a month adds management whatever the level. A head's own request: HR, IT and SMO (the head's step is skipped, they cannot approve their
// own) up to `level2Max`, and management beyond.
export function chooseMissedPunchKind({ nth, monthNth, isHead = false, level1Max, level2Max, monthMax }) {
  const monthExtra = monthNth > monthMax;
  if (isHead) return nth > level2Max || monthExtra ? REGULARIZATION_KINDS.LEVEL3 : REGULARIZATION_KINDS.LEVEL2;
  if (nth <= level1Max) return monthExtra ? REGULARIZATION_KINDS.MONTH : REGULARIZATION_KINDS.LEVEL1;
  if (nth <= level2Max) return monthExtra ? REGULARIZATION_KINDS.LEVEL3 : REGULARIZATION_KINDS.LEVEL2;
  return REGULARIZATION_KINDS.LEVEL3;
}

// input:
//   today, nowMs   the India date and the instant now
//   date           the shift date asked for
//   day            how the sheet reads that day now: { status ('ABSENT' | 'MISSED_PUNCH' | ...), waitingLeave }
//   missing        'IN' | 'OUT' | 'BOTH';  claimedIn / claimedOut  'HH:MM' (India time) or empty
//   reason
//   joinedOn       the date the employment started (the employee year runs from it)
//   isHead         the employee heads a department
//   live           the employee's requests that are waiting or approved: [{ date }] (the employee year and the calendar month of `date`)
//   settings       { withinDays, level1Max, level2Max, monthMax, lockDay, lockTime }
// -> { errors: [{ code, message }], kind, nth, monthNth, deadline, period }
export function planRegularization(input) {
  const { today, nowMs, date, day, missing, claimedIn, claimedOut, reason, joinedOn, isHead, live, settings } = input;
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });

  const deadline = regulariseDeadline(date, settings.withinDays);
  const { nth, monthNth, period } = countFor({ joinedOn, date, live });

  if (date < joinedOn) fail("BEFORE_JOINING", "You had not joined on this day.");
  else if (day.waitingLeave) fail("LEAVE_WAITING", "A leave application for this day is waiting for approval. Withdraw it or wait for its decision first.");
  else if (day.status !== "ABSENT" && day.status !== "MISSED_PUNCH") fail("NOT_A_MISSED_PUNCH", "Only a day that reads absent or missed punch can be regularised.");
  if (live.some((request) => request.date === date)) fail("ALREADY_ASKED", "There is already a request for this day.");

  if (today > deadline) fail("TOO_LATE", `The last day to ask for ${dmy(date)} was ${dmy(deadline)}.`);
  else if (nowMs >= lockInstant(date, settings.lockDay, settings.lockTime)) fail("AFTER_LOCK", `Attendance for ${monthName(date)} is locked, so a regularisation cannot be asked for it now.`);

  if (!Object.values(MISSING).includes(missing)) fail("MISSING", "Say which punch you missed.");
  const needsIn = missing === MISSING.IN || missing === MISSING.BOTH;
  const needsOut = missing === MISSING.OUT || missing === MISSING.BOTH;
  if (needsIn && !TIME.test(String(claimedIn ?? ""))) fail("CLAIMED_IN", "Enter the time you came (HH:MM).");
  if (needsOut && !TIME.test(String(claimedOut ?? ""))) fail("CLAIMED_OUT", "Enter the time you left (HH:MM).");

  const text = String(reason ?? "").trim();
  if (text.length < REASON_MIN) fail("REASON", `Enter the reason (at least ${REASON_MIN} characters).`);
  else if (text.length > REASON_MAX) fail("REASON", `Keep the reason to ${REASON_MAX} characters.`);

  return { errors, kind: chooseMissedPunchKind({ nth, monthNth, isHead, level1Max: settings.level1Max, level2Max: settings.level2Max, monthMax: settings.monthMax }), nth, monthNth, deadline, period };
}
