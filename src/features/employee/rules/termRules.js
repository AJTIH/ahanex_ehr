// The pure rules of HR Policy - TMC (Draft 2, final) for terms, renewals and probation. No I/O, no database, no clock
// (callers pass "today"), so every rule is testable with plain values. Dates are calendar days as "YYYY-MM-DD" text; the
// maths runs in UTC, so no time zone can shift a day.
import { STAGES, STAGE_LABELS } from "../../employment-category/constants/stages.js";

export { STAGES, STAGE_LABELS };

const MS_DAY = 86_400_000;
const parts = (day) => day.split("-").map(Number);
const toMs = (day) => {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d);
};
const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day, count) => toDay(toMs(day) + count * MS_DAY);
export const dayBefore = (day) => addDays(day, -1);
// Whole calendar days from `fromDay` to `toDay` (negative when `toDay` is earlier).
export const daysBetween = (fromDay, toDayValue) => Math.round((toMs(toDayValue) - toMs(fromDay)) / MS_DAY);

// Calendar month add; the day is clamped to the last day of the target month (31 Aug + 6 months = 28/29 Feb).
export function addMonths(day, months) {
  const [y, m, d] = parts(day);
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return toDay(Date.UTC(year, month, Math.min(d, lastDay)));
}

// The last day of a term that starts on `startDay` (1 Jun 2026 + 12 months ends 31 May 2027). NULL for a term without an end.
export function termEnd(startDay, termMonths) {
  return termMonths === null || termMonths === undefined ? null : dayBefore(addMonths(startDay, termMonths));
}

// Today at the campus (Asia/Kolkata) as YYYY-MM-DD.
export const campusToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);

// What can follow a term of this stage. Trainee, NATS and Permanent have no next term: they end or stay.
// A contract or a post-retirement contract can also be CLOSED: it ends on its end date and the employee leaves (no next term).
export function nextStageOptions(stage) {
  if (stage === "CONTRACT") return { renew: "CONTRACT", convert: "PERMANENT", close: true };
  if (stage === "POST_RETIREMENT") return { renew: "POST_RETIREMENT", convert: null, close: true };
  return { renew: null, convert: null, close: false };
}

export const closeReasonFor = (fromStage, toStage) => (fromStage === toStage ? "RENEWED" : "CONVERTED");

// Post-retirement contracts: at most `maxTotalMonths` (36) in all. `terms` are the person's post-retirement terms so far.
export const postRetirementMonthsUsed = (terms) => terms.reduce((sum, term) => sum + Number(term.termMonths ?? 0), 0);

export function canAddPostRetirementTerm(usedMonths, newTermMonths, maxTotalMonths) {
  if (maxTotalMonths === null || maxTotalMonths === undefined || usedMonths + newTermMonths <= maxTotalMonths) return { ok: true };
  return { ok: false, reason: `Post-retirement contracts are limited to ${maxTotalMonths} months in all (${usedMonths} used). After that the person can only be engaged on a consultancy basis, outside the HRM.` };
}

// A trainee or NATS apprentice who finished and is engaged again keeps the SAME Emp ID only inside the gap.
// A start before the last day of the earlier employment is a data error, not a "no".
export function sameEmploymentAfterTraining({ lastEndedOn, lastEndReason, lastStage, newStart, maxGapDays }) {
  if (!lastEndedOn || lastEndReason !== "COMPLETED" || (lastStage !== "NATS" && lastStage !== "TRAINEE")) return false;
  const gap = daysBetween(lastEndedOn, newStart);
  if (gap < 0) throw new RangeError("The new start date is before the last day of the earlier employment.");
  return gap <= maxGapDays;
}

// A new joiner serves probation; a person moving on from a contract or post-retirement term does not. A trainee or
// NATS apprentice engaged as Contract is a new joiner (their training time does not count).
export function needsProbation({ category, previousStage }) {
  return Boolean(category.hasProbation) && (previousStage === null || previousStage === undefined || previousStage === "NATS" || previousStage === "TRAINEE");
}

// Day 1 is the start day. Mid review between day 85 and 95, final review between day 145 and 155.
export function probationSchedule(startDay, baseDays) {
  return {
    endsOn: addDays(startDay, baseDays - 1),
    midReviewFrom: addDays(startDay, 84),
    midReviewTo: addDays(startDay, 94),
    finalReviewFrom: addDays(startDay, 144),
    finalReviewTo: addDays(startDay, 154),
  };
}

// Extension of at most `maxExtension` days in all, and the whole probation never beyond `maxTotal` days.
export function canExtendProbation({ extensionDays, addDays: add, baseDays, maxExtension, maxTotal }) {
  if (!Number.isInteger(add) || add < 1) return { ok: false, reason: "Enter the number of days to extend, at least 1." };
  if (extensionDays + add > maxExtension) return { ok: false, reason: `Probation can be extended by at most ${maxExtension} days in all (${extensionDays} already used).` };
  if (baseDays + extensionDays + add > maxTotal) return { ok: false, reason: `Probation can last at most ${maxTotal} days in all.` };
  return { ok: true };
}

// Days from today to the last day of the term (negative when it is already over).
export const renewalDaysLeft = (termEndDay, todayDay) => daysBetween(todayDay, termEndDay);

// The "N days to go" note of the employee list: its text and a tone (success > 90 days, warning 31-90, danger 30 or fewer / over).
// null when the term has no end day.
export function termCountdown(termEndDay, todayDay) {
  if (!termEndDay) return null;
  const days = renewalDaysLeft(termEndDay, todayDay);
  if (days < 0) return { days, tone: "danger", text: `${-days} ${-days === 1 ? "day" : "days"} overdue` };
  if (days === 0) return { days, tone: "danger", text: "Ends today" };
  return { days, tone: days > 90 ? "success" : days > 30 ? "warning" : "danger", text: `${days} ${days === 1 ? "day" : "days"} to go` };
}

// The same note for a probation: much shorter than a term, so the tones turn at 30 and 7 days (danger: 7 or fewer, or over; warning: 8-30; success: more).
export function probationCountdown(endsOnDay, todayDay) {
  if (!endsOnDay) return null;
  const days = renewalDaysLeft(endsOnDay, todayDay);
  if (days < 0) return { days, tone: "danger", text: `${-days} ${-days === 1 ? "day" : "days"} overdue` };
  if (days === 0) return { days, tone: "danger", text: "Ends today" };
  return { days, tone: days <= 7 ? "danger" : days <= 30 ? "warning" : "success", text: `${days} ${days === 1 ? "day" : "days"} to go` };
}

// The review starts `reviewDays` before the term ends and stays open while overdue. A term without an end never appears.
export const isInRenewalWindow = (termEndDay, todayDay, reviewDays) => Boolean(termEndDay) && renewalDaysLeft(termEndDay, todayDay) <= reviewDays;
