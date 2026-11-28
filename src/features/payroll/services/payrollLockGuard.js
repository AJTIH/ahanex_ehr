import "server-only";
import { errors } from "@/lib/errors";
import * as payrollPeriodRepository from "@/features/payroll/repositories/payrollPeriodRepository";
import { monthBoundsOf } from "@/features/payroll/rules/month";

// Every payroll_periods read is a locking one (FOR SHARE): a start in progress is waited for and a lock committed after the caller's earlier reads is still seen.
// The one lock check every write path that feeds pay calls INSIDE its transaction, with the DATE OF THE DATA (not today).
// A payroll_periods row exists only while a DEPARTMENT's month is Locked or Finalised, so a row for the department and month means "closed". A person's data
// follows the department that pays them that month; data of a whole organization (or the campus) is closed when any of its departments is (and, for the
// calendar of one organization, when another organization's department that pays someone who was in it is: assertRangeOpen).
//
// The range forms check every month a write touches. A change that stays in force with no end (a backdated transfer, leaving date or pay line) changes
// every month from its date to today, so its caller passes `throughToday(date)` as the end: only past months can be Locked, so nothing is missed.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;

export function lockedMessage(month) {
  const [year, number] = month.split("-");
  return `Payroll for ${MONTH_NAMES[Number(number) - 1]} ${year} is running or closed. This cannot change.`;
}

// The guard's refusal: a CONFLICT with the plain message, marked so a system job can tell it apart and defer the item (isMonthLockedError).
function lockedError(month) {
  const error = errors.conflict(lockedMessage(month));
  error.payrollLocked = true;
  error.month = month;
  return error;
}

export const isMonthLockedError = (error) => Boolean(error?.payrollLocked);

function requireDate(date) {
  if (typeof date !== "string" || !DATE_TEXT.test(date)) throw errors.validation("A date (YYYY-MM-DD) is needed to check the payroll month.");
}

// [from, to] in order (to defaults to from), both checked.
function rangeOf(from, to) {
  requireDate(from);
  const end = to ?? from;
  requireDate(end);
  return from <= end ? [from, end] : [end, from];
}

const campusToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

// The end of the range an open-ended change touches: today (India), or the date itself when it is later.
export function throughToday(date) {
  requireDate(date);
  const today = campusToday();
  return date > today ? date : today;
}

// The bounds of a 'YYYY-MM' month, or a validation error (a date such as 2026-13-01 passes the text check but is no month).
function boundsOf(month) {
  const bounds = monthBoundsOf(month);
  if (!bounds) throw errors.validation("A date (YYYY-MM-DD) is needed to check the payroll month.");
  return bounds;
}

// The month of the date, in ANY department of the organization (data that belongs to the whole organization). One range read of that single month.
export async function assertMonthOpen(conn, organizationId, date) {
  requireDate(date);
  const month = date.slice(0, 7);
  const period = await payrollPeriodRepository.findPeriodInRangeForShare(organizationId, month, month, conn);
  if (period) throw lockedError(month);
}

// One day of one term: the lock of that month's PAYING department (the range form below, for one day).
export const assertMonthOpenForEmployee = (conn, employeeId, date) => assertRangeOpenForEmployee(conn, employeeId, date, date);

// Data of ONE organization's calendar (its own holiday), for every month of [from, to]. Refused when
//   1. any department of the organization is Locked or Finalised in a month of the range, or
//   2. a department of ANOTHER organization is, and it pays someone who was assigned to this organization on a day of the range inside that month.
// The second is the decision of 2026-11-26 that the payroll calendar is per organization: a person who moved from A to B is paid by B's department, but the
// days she spent in A are read with A's holidays, so A's holiday changes her line. Example: the Hospital adds a holiday on 5 Oct; Rani was in the Hospital until
// 11 Oct and the College's ICU pays her October, so the change is refused while the College's ICU October is Locked, and allowed when only a College department
// that does not pay her is. The second check is a locking read of the other organizations' periods (a start in progress is waited for) and one plain read per
// month that has any.
export async function assertRangeOpen(conn, organizationId, from, to) {
  const [start, end] = rangeOf(from, to);
  const period = await payrollPeriodRepository.findPeriodInRangeForShare(organizationId, start.slice(0, 7), end.slice(0, 7), conn);
  if (period) throw lockedError(period.month);
  await assertOtherOrganizationsPayingOpen(conn, organizationId, start, end);
}

async function assertOtherOrganizationsPayingOpen(conn, organizationId, start, end) {
  const periods = await payrollPeriodRepository.listOtherOrganizationPeriodsInRangeForShare(organizationId, start.slice(0, 7), end.slice(0, 7), conn);
  if (periods.length === 0) return;
  const departmentsOf = new Map(); // month -> the departments of other organizations with a period that month (oldest month first: the rows come ordered)
  for (const period of periods) {
    if (!departmentsOf.has(period.month)) departmentsOf.set(period.month, []);
    departmentsOf.get(period.month).push(period.departmentId);
  }
  for (const [month, departmentIds] of departmentsOf) {
    const bounds = boundsOf(month);
    const days = { from: start > bounds.first ? start : bounds.first, to: end < bounds.last ? end : bounds.last };
    if (await payrollPeriodRepository.isAnyDepartmentPayingOrganizationDays(departmentIds, organizationId, month, days.from, days.to, conn)) throw lockedError(month);
  }
}

// Every month of [from, to] for every organization of the campus (campus-wide data such as a holiday with no institution limit).
export async function assertCampusRangeOpen(conn, campusId, from, to) {
  const [start, end] = rangeOf(from, to);
  const period = await payrollPeriodRepository.findCampusPeriodInRangeForShare(campusId, start.slice(0, 7), end.slice(0, 7), conn);
  if (period) throw lockedError(period.month);
}

// Every month of [from, to] for ONE department (a change aimed at that department, such as a backdated hire into it).
export async function assertRangeOpenForDepartment(conn, departmentId, from, to) {
  const [start, end] = rangeOf(from, to);
  const [period] = await payrollPeriodRepository.listDepartmentPeriodsInRangeForShare(departmentId, start.slice(0, 7), end.slice(0, 7), conn);
  if (period) throw lockedError(period.month);
}

// A department's duty roster for a month (rosterService passes the month's first day; any date of the month does): refused when the department itself is
// Locked or Finalised for it, or when a department that PAYS a person assigned to the department that month is (a person who moved in the month is paid by
// the last department). The people are read from the assignments, not the roster entries, because this runs before the write: a save that adds someone's
// first entry of the month is refused too. One locking read.
export async function assertRosterMonthOpen(conn, departmentId, month) {
  requireDate(month);
  const monthText = boundsOf(month.slice(0, 7)).month;
  const period = await payrollPeriodRepository.findRosterMonthPeriodForShare(departmentId, monthText, conn);
  if (period) throw lockedError(period.month);
}

// Every month of [from, to] for one person: a person's data on any day of a month is protected by the lock of THAT MONTH's paying department (the department
// of the assignment on the last day they are employed in the month; design-hr-payroll-by-department 4.3). Example: Rani moves from Nursing to ICU on 12 Oct,
// so her leave on 5 Oct is refused while ICU's October is Locked, and allowed when only Nursing's is.
//   1. The assignment spans over the WHOLE months the range touches (never the clipped range: 5 Oct alone would show only Nursing). None = nothing to lock.
//   2. The departments of those spans are the only possible paying departments. Their rows in the range are read (locking reads); none = open (the usual
//      case: two or three cheap reads).
//   3. Each (department, month) that has a row, oldest month first: refused if that department pays the person that month. A row of a department that does
//      not pay that month (Nursing's October, for Rani) does not refuse.
async function assertPayingDepartmentsOpen(conn, owner, from, to) {
  const [start, end] = rangeOf(from, to);
  const fromMonth = boundsOf(start.slice(0, 7));
  const toMonth = boundsOf(end.slice(0, 7));
  const spans = await payrollPeriodRepository.assignmentSpansOf(owner, fromMonth.first, toMonth.last, conn);
  if (spans.length === 0) return;

  const periods = [];
  for (const departmentId of new Set(spans.map((span) => span.departmentId))) {
    periods.push(...(await payrollPeriodRepository.listDepartmentPeriodsInRangeForShare(departmentId, fromMonth.month, toMonth.month, conn)));
  }
  if (periods.length === 0) return;

  periods.sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.departmentId - b.departmentId));
  for (const period of periods) {
    if (await payrollPeriodRepository.isPayingDepartmentOf(owner, period.departmentId, period.month, conn)) throw lockedError(period.month);
  }
}

// One term (employees.id).
export const assertRangeOpenForEmployee = (conn, employeeId, from, to) => assertPayingDepartmentsOpen(conn, { employeeId }, from, to);

// Every term of an employment (employments.id): the leave, attendance-request and leave-ledger rows are kept per employment. A month is refused when the
// department that pays any of its terms that month is Locked or Finalised.
export const assertRangeOpenForEmployment = (conn, employmentId, from, to) => assertPayingDepartmentsOpen(conn, { employmentId }, from, to);
