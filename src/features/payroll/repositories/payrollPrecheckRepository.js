import "server-only";
import { db } from "@/lib/db/mysql";
import { payingDepartmentParams, payingDepartmentSql, termWindowParams, termWindowSql } from "@/features/payroll/repositories/payrollPayingDepartment";

// Counts only (COUNT(*)), always bounded by the month's first and last day ('YYYY-MM-DD'). Nothing here writes.
// Per DEPARTMENT, for its PAYING people (design-hr-payroll-by-department 4.3, 4.4): the people whose term overlapping the month is paid by the
// department (payrollPayingDepartment). The pre-check reads by person (employment_id), not by the department on each day: a pending item of a day
// the person spent in an earlier department blocks the department that pays them, not the old one.

const count = (rows) => Number(rows[0]?.n ?? 0);
const FOREVER = "CAST('9999-12-31' AS DATE)";

// The employment_id of every term paid by the department in the month: the term and its employment overlap the month (payrollRunRepository's
// EMPLOYEES_FROM rule), the term has an assignment to the department overlapping the month (narrows the candidates through
// idx_employment_assignments_department; the paying assignment is always one of them), and the paying department of the term is the department.
// Own aliases (pe, pm, pa) so it nests inside a query that already uses e / m / a.
const PAYING_EMPLOYMENTS = `SELECT pe.employment_id FROM employees pe JOIN employments pm ON pm.id = pe.employment_id
  WHERE ${termWindowSql("pe", "pm")}
    AND pe.id IN (SELECT pa.employee_id FROM employment_assignments pa
                   WHERE pa.department_id = ? AND pa.effective_from <= ? AND COALESCE(pa.effective_to, ${FOREVER}) >= ?)
    AND ${payingDepartmentSql("pe", "pm")} = ?`;
// In text order: the term window (five), the assignment (department, last, first), the fragment's three, department.
const payingParams = (departmentId, { first, last }) => [...termWindowParams({ first, last }), departmentId, last, first, ...payingDepartmentParams({ first, last }), departmentId];

export async function countPendingRegularizations(departmentId, { first, last }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM attendance_regularizations
      WHERE status = 'PENDING' AND shift_date BETWEEN ? AND ? AND employment_id IN (${PAYING_EMPLOYMENTS})`,
    [first, last, ...payingParams(departmentId, { first, last })],
  );
  return count(rows);
}

export async function countPendingOneHour(departmentId, { first, last }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM one_hour_permissions
      WHERE status = 'PENDING' AND permission_date BETWEEN ? AND ? AND employment_id IN (${PAYING_EMPLOYMENTS})`,
    [first, last, ...payingParams(departmentId, { first, last })],
  );
  return count(rows);
}

// Applications not yet decided (PENDING) that cover any day of the month, including days spent in another department.
export async function countPendingLeave(departmentId, { first, last }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM leave_applications
      WHERE status = 'PENDING' AND from_date <= ? AND to_date >= ? AND employment_id IN (${PAYING_EMPLOYMENTS})`,
    [last, first, ...payingParams(departmentId, { first, last })],
  );
  return count(rows);
}

// Paying people with an assignment overlapping the month in ANY department (any term of their employment) that has no PUBLISHED roster for the
// month. Each person once. roster_periods.period_month is the 1st of the month.
export async function countUnpublishedRoster(departmentId, { first, last }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(DISTINCT e.employment_id) AS n
       FROM employees e
       JOIN employment_assignments a ON a.employee_id = e.id AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?
      WHERE e.employment_id IN (${PAYING_EMPLOYMENTS})
        AND NOT EXISTS (SELECT 1 FROM roster_periods rp WHERE rp.department_id = a.department_id AND rp.period_month = ? AND rp.status = 'PUBLISHED')`,
    [last, first, ...payingParams(departmentId, { first, last }), first],
  );
  return count(rows);
}

// Paying people whose paid term has no (unvoided) pay line in force on any day of the month. Each person once.
export async function countWithoutWageLines(departmentId, { first, last }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT COUNT(DISTINCT e.employment_id) AS n
       FROM employees e JOIN employments m ON m.id = e.employment_id
      WHERE ${termWindowSql("e", "m")}
        AND e.id IN (SELECT a.employee_id FROM employment_assignments a
                      WHERE a.department_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?)
        AND ${payingDepartmentSql("e", "m")} = ?
        AND NOT EXISTS (SELECT 1 FROM employee_pay_lines l WHERE l.employee_id = e.id AND l.voided_at IS NULL AND l.effective_from <= ? AND (l.effective_to IS NULL OR l.effective_to >= ?))`,
    [...termWindowParams({ first, last }), departmentId, last, first, ...payingDepartmentParams({ first, last }), departmentId, last, first],
  );
  return count(rows);
}

// Other months of the department that are still LOCKED (another department's months do not block it).
// `lock` makes it a locking read (FOR SHARE), used by a START: it then sees (and waits for) another month's lock that a concurrent start of the same department has
// inserted but not committed. A plain read cannot: under REPEATABLE READ it shows the view fixed at the transaction's first plain read, so two starts of different
// months (whose lock rows do not collide on the unique key) could each miss the other's row and both stay Locked. With the locking read the second one waits; if both
// wait for each other one is rolled back as a deadlock, which the start turns into the friendly "Another change is in progress".
export async function countOtherLockedMonths(departmentId, month, conn = db, { lock = false } = {}) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM payroll_periods WHERE department_id = ? AND status = 'LOCKED' AND period_month <> ?${lock ? " FOR SHARE" : ""}`,
    [departmentId, month],
  );
  return count(rows);
}
