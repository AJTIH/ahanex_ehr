import "server-only";
import { db } from "@/lib/db/mysql";
import { payingDepartmentParams, payingDepartmentSql, termWindowParams, termWindowSql } from "@/features/payroll/repositories/payrollPayingDepartment";

// SQL only. The grouped reads behind the Payroll generation department list (payrollReviewService.listDepartments, design-hr-payroll-by-department 4.8).
// Each function answers for a LIST of departments (at most MAX_DEPARTMENTS) in ONE statement, grouped by department, so a page costs the same number of
// statements whether it shows 5 departments or 50 (no query per department). `bounds` is { first, last } of the month ('YYYY-MM-DD', rules/month).
// Per department the people are the terms the department PAYS in the month, by the one shared fragment (payrollPayingDepartment): a person is counted once
// per term and only by the department that pays that term, never by an earlier department of the same month. Each function -> Map(departmentId -> value);
// a department with nothing to count is absent from the map. Nothing here writes.
const FOREVER = "CAST('9999-12-31' AS DATE)";
const MAX_DEPARTMENTS = 1000; // listScopedDepartments' own cap: one organization's departments always fit
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");

// Whole positive ids, each once; more than MAX_DEPARTMENTS is a programming error (fails closed rather than reading a silently shortened list).
function cleanIds(departmentIds) {
  const ids = [...new Set((departmentIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length > MAX_DEPARTMENTS) throw new Error(`More than ${MAX_DEPARTMENTS} departments in one payroll list read.`);
  return ids;
}

// Terms paid in the month by one of the departments: the term and its employment overlap the month (payrollRunRepository's EMPLOYEES_FROM rule), the
// term has an assignment to one of the departments overlapping the month (narrows the candidates; the paying assignment is always one of them), and
// paying_department_id is the term's paying department. The caller keeps only the rows whose paying_department_id is one of the departments (a NULL
// paying department, no assignment on any day employed, is in no list). Own aliases (pt, pm, pa) so it nests anywhere.
const payingTermsSql = (n) => `SELECT pt.id AS employee_id, pt.employment_id, ${payingDepartmentSql("pt", "pm")} AS paying_department_id
    FROM employees pt JOIN employments pm ON pm.id = pt.employment_id
   WHERE ${termWindowSql("pt", "pm")}
     AND EXISTS (SELECT 1 FROM employment_assignments pa
                  WHERE pa.employee_id = pt.id AND pa.department_id IN (${marks(n)}) AND pa.effective_from <= ? AND COALESCE(pa.effective_to, ${FOREVER}) >= ?)`;
// In text order: the fragment's three (it sits in the SELECT list), the term window (five), the departments, the assignment (last, first).
const payingTermsParams = (ids, { first, last }) => [...payingDepartmentParams({ first, last }), ...termWindowParams({ first, last }), ...ids, last, first];

const toCountMap = (rows, column = "n") => new Map(rows.map((r) => [Number(r.department_id), Number(r[column] ?? 0)]));

// The month's period row of each department that has one (Locked or Finalised; no row = Open). The unique key (department_id, period_month) gives at most
// one row per department. -> Map(departmentId -> { id, status, jobState, employeesTotal, employeesDone, cancelRequested }). No amount.
export async function listPeriodsOfMonth(departmentIds, month, conn = db) {
  const ids = cleanIds(departmentIds);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT id, department_id, status, job_state, employees_total, employees_done, cancel_requested
       FROM payroll_periods WHERE period_month = ? AND department_id IN (${marks(ids.length)}) LIMIT ${MAX_DEPARTMENTS}`,
    [month, ...ids],
  );
  return new Map(
    rows.map((r) => [
      Number(r.department_id),
      {
        id: Number(r.id),
        status: r.status,
        jobState: r.job_state,
        employeesTotal: Number(r.employees_total),
        employeesDone: Number(r.employees_done),
        cancelRequested: Boolean(Number(r.cancel_requested)),
      },
    ]),
  );
}

// How many terms each department pays in the month (= payrollRunRepository.countEmployeesForDepartment, for many departments at once).
export async function countPayingEmployees(departmentIds, bounds, conn = db) {
  const ids = cleanIds(departmentIds);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT t.paying_department_id AS department_id, COUNT(*) AS n
       FROM (${payingTermsSql(ids.length)}) t
      WHERE t.paying_department_id IN (${marks(ids.length)})
      GROUP BY t.paying_department_id`,
    [...payingTermsParams(ids, bounds), ...ids],
  );
  return toCountMap(rows);
}

// The pre-check's four person blockers for each department (= payrollPrecheckRepository countPendingRegularizations, countPendingOneHour,
// countPendingLeave, countUnpublishedRoster, for many departments at once), in one statement. `paid` holds each (employment, paying department) pair
// once, exactly the employment_ids PAYING_EMPLOYMENTS gives a department, so a pending item of a person counts for the department that pays them (also
// for a day spent in an earlier department) and for no other one.
// -> Map(departmentId -> { regularizations, oneHour, leave, roster }).
export async function countPersonBlockers(departmentIds, bounds, conn = db) {
  const ids = cleanIds(departmentIds);
  if (ids.length === 0) return new Map();
  const { first, last } = bounds;
  const [rows] = await conn.execute(
    `WITH paid AS (
       SELECT DISTINCT t.employment_id, t.paying_department_id AS department_id
         FROM (${payingTermsSql(ids.length)}) t
        WHERE t.paying_department_id IN (${marks(ids.length)})
     )
     SELECT b.department_id,
            SUM(b.kind = 'REGULARIZATION') AS regularizations,
            SUM(b.kind = 'ONE_HOUR') AS one_hour,
            SUM(b.kind = 'LEAVE') AS leave_count,
            SUM(b.kind = 'ROSTER') AS roster
       FROM (SELECT p.department_id, 'REGULARIZATION' AS kind
               FROM attendance_regularizations r JOIN paid p ON p.employment_id = r.employment_id
              WHERE r.status = 'PENDING' AND r.shift_date BETWEEN ? AND ?
             UNION ALL
             SELECT p.department_id, 'ONE_HOUR'
               FROM one_hour_permissions o JOIN paid p ON p.employment_id = o.employment_id
              WHERE o.status = 'PENDING' AND o.permission_date BETWEEN ? AND ?
             UNION ALL
             SELECT p.department_id, 'LEAVE'
               FROM leave_applications l JOIN paid p ON p.employment_id = l.employment_id
              WHERE l.status = 'PENDING' AND l.from_date <= ? AND l.to_date >= ?
             UNION ALL
             SELECT p.department_id, 'ROSTER'
               FROM paid p
              WHERE EXISTS (SELECT 1 FROM employees x
                              JOIN employment_assignments a ON a.employee_id = x.id AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?
                             WHERE x.employment_id = p.employment_id
                               AND NOT EXISTS (SELECT 1 FROM roster_periods rp WHERE rp.department_id = a.department_id AND rp.period_month = ? AND rp.status = 'PUBLISHED'))) b
      GROUP BY b.department_id`,
    // In text order: the paying terms, the departments again (paid's WHERE), missed punch (first, last), one hour (first, last), leave (last, first),
    // roster (assignment last, first; roster_periods.period_month is the 1st of the month).
    [...payingTermsParams(ids, bounds), ...ids, first, last, first, last, last, first, last, first, first],
  );
  return new Map(
    rows.map((r) => [
      Number(r.department_id),
      { regularizations: Number(r.regularizations ?? 0), oneHour: Number(r.one_hour ?? 0), leave: Number(r.leave_count ?? 0), roster: Number(r.roster ?? 0) },
    ]),
  );
}

// Other months of each department that are still LOCKED (= payrollPrecheckRepository.countOtherLockedMonths, for many departments at once).
export async function countOtherLockedMonths(departmentIds, month, conn = db) {
  const ids = cleanIds(departmentIds);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT department_id, COUNT(*) AS n FROM payroll_periods
      WHERE department_id IN (${marks(ids.length)}) AND status = 'LOCKED' AND period_month <> ?
      GROUP BY department_id`,
    [...ids, month],
  );
  return toCountMap(rows);
}

// The run total (net of the lines that are paid; EXCLUDED lines are left out, as payrollRunRepository.summary) of each period, as a DECIMAL string.
// SENSITIVE: the caller gates it (PAYROLL.VIEW, the sensitive switch) and audits the read. -> Map(periodId -> '12345.00'); a period with no line is absent.
export async function netTotalsOfPeriods(periodIds, conn = db) {
  const ids = cleanIds(periodIds);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT period_id, CAST(COALESCE(SUM(CASE WHEN status <> 'EXCLUDED' THEN net END), 0) AS DECIMAL(14,2)) AS net_total
       FROM payroll_run_lines WHERE period_id IN (${marks(ids.length)})
      GROUP BY period_id`,
    ids,
  );
  return new Map(rows.map((r) => [Number(r.period_id), String(r.net_total)]));
}
