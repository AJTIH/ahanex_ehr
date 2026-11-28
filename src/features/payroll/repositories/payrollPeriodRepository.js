import "server-only";
import { db } from "@/lib/db/mysql";
import { payingDepartmentParams, payingDepartmentSql, termWindowParams, termWindowSql } from "@/features/payroll/repositories/payrollPayingDepartment";
import { monthBoundsOf } from "@/features/payroll/rules/month";

// payroll_periods: one row per DEPARTMENT and month, and a row exists ONLY while that department's month is Locked or Finalised (no row = Open).
// organization_id is the department's organization (kept for the organization screens). period_month is CHAR(7) text, so no DATE is read here.
const COLUMNS = `id, campus_id, organization_id, department_id, period_month, status, started_by, DATE_FORMAT(started_at, '%Y-%m-%d %H:%i:%s') AS started_at,
       job_state, employees_total, employees_done, job_error, cancel_requested`;

function toPeriod(row) {
  return {
    id: Number(row.id),
    campusId: Number(row.campus_id),
    organizationId: Number(row.organization_id),
    departmentId: Number(row.department_id),
    month: row.period_month,
    status: row.status,
    startedBy: Number(row.started_by),
    startedAt: row.started_at,
    jobState: row.job_state,
    employeesTotal: Number(row.employees_total),
    employeesDone: Number(row.employees_done),
    jobError: row.job_error ?? null,
    cancelRequested: Boolean(Number(row.cancel_requested)),
  };
}

export async function findOrganization(organizationId, conn = db) {
  const [rows] = await conn.execute("SELECT id, campus_id FROM organizations WHERE id = ? LIMIT 1", [organizationId]);
  return rows[0] ? { id: Number(rows[0].id), campusId: Number(rows[0].campus_id) } : null;
}

// The department a run is started for, with the organization it belongs to and that organization's campus.
export async function findDepartment(departmentId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.organization_id, o.campus_id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE d.id = ? LIMIT 1",
    [departmentId],
  );
  return rows[0]
    ? { id: Number(rows[0].id), organizationId: Number(rows[0].organization_id), campusId: Number(rows[0].campus_id), name: rows[0].name }
    : null;
}

export async function findPeriod(departmentId, month, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM payroll_periods WHERE department_id = ? AND period_month = ? LIMIT 1`, [departmentId, month]);
  return rows[0] ? toPeriod(rows[0]) : null;
}

export async function findPeriodForUpdate(departmentId, month, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM payroll_periods WHERE department_id = ? AND period_month = ? LIMIT 1 FOR UPDATE`, [departmentId, month]);
  return rows[0] ? toPeriod(rows[0]) : null;
}

// The guard's read: a locking read (FOR SHARE) so a write transaction sees a lock committed after its earlier reads and waits for a start in progress.
export async function findPeriodForShare(departmentId, month, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM payroll_periods WHERE department_id = ? AND period_month = ? LIMIT 1 FOR SHARE`, [departmentId, month]);
  return rows[0] ? toPeriod(rows[0]) : null;
}

// job_state starts QUEUED. The UNIQUE (department_id, period_month) key refuses a second start. organizationId is the department's organization.
export async function insertLocked({ campusId, organizationId, departmentId, month, startedBy }, conn) {
  const [result] = await conn.execute(
    "INSERT INTO payroll_periods (campus_id, organization_id, department_id, period_month, status, started_by, job_state) VALUES (?, ?, ?, ?, 'LOCKED', ?, 'QUEUED')",
    [campusId, organizationId, departmentId, month, startedBy],
  );
  return Number(result.insertId);
}

export async function setCancelRequested(periodId, conn) {
  await conn.execute("UPDATE payroll_periods SET cancel_requested = 1 WHERE id = ?", [periodId]);
}

// Deletes the snapshot items, the lines, then the period row (the history in payroll_period_events stays).
export async function deleteOpenable(periodId, conn) {
  await conn.execute("DELETE i FROM payroll_run_line_items i JOIN payroll_run_lines l ON l.id = i.run_line_id WHERE l.period_id = ?", [periodId]);
  await conn.execute("DELETE FROM payroll_run_lines WHERE period_id = ?", [periodId]);
  await conn.execute("DELETE FROM payroll_periods WHERE id = ?", [periodId]);
}

// --- The background job (payrollRunJob) ---

// The next period the job has to work on, row-locked for the caller's transaction. SKIP LOCKED: a period another transaction holds (a chunk being written,
// a cancel in progress) is passed over, never waited for. Oldest first. A Locked period with a cancel request is picked whatever its job state, so a cancel
// that met a failure (or any other end state) is still carried out; a FAILED or DONE period without one is never picked again.
export async function claimNextForUpdate(conn) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM payroll_periods WHERE status = 'LOCKED' AND (job_state IN ('QUEUED', 'RUNNING') OR cancel_requested = 1)
      ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`,
  );
  return rows[0] ? toPeriod(rows[0]) : null;
}

export async function findPeriodByIdForUpdate(periodId, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM payroll_periods WHERE id = ? LIMIT 1 FOR UPDATE`, [periodId]);
  return rows[0] ? toPeriod(rows[0]) : null;
}

export async function setJobRunning(periodId, employeesTotal, conn) {
  await conn.execute("UPDATE payroll_periods SET job_state = 'RUNNING', employees_total = ?, job_error = NULL WHERE id = ?", [employeesTotal, periodId]);
}

export async function setJobProgress(periodId, employeesDone, conn) {
  await conn.execute("UPDATE payroll_periods SET employees_done = ? WHERE id = ?", [employeesDone, periodId]);
}

export async function setJobDone(periodId, employeesDone, conn) {
  await conn.execute("UPDATE payroll_periods SET job_state = 'DONE', employees_done = ?, job_error = NULL WHERE id = ?", [employeesDone, periodId]);
}

// Only a QUEUED or RUNNING job can fail, and never over a requested cancel (the next step removes that period instead). `error` is a plain sentence
// (no amount, no SQL, no secret), clipped to the column. -> rows changed.
export async function setJobFailed(periodId, error, conn) {
  const [result] = await conn.execute(
    "UPDATE payroll_periods SET job_state = 'FAILED', job_error = ? WHERE id = ? AND job_state IN ('QUEUED', 'RUNNING') AND cancel_requested = 0",
    [String(error).slice(0, 500), periodId],
  );
  return result.affectedRows;
}

// Worker start-up: a RUNNING period belongs to a process that died. Back to QUEUED; the job resumes after the last line it stored. -> rows changed.
export async function requeueRunning(conn = db) {
  const [result] = await conn.execute("UPDATE payroll_periods SET job_state = 'QUEUED' WHERE status = 'LOCKED' AND job_state = 'RUNNING'");
  return result.affectedRows;
}

// A list size is a whole number from 1 to 120 (24 when it is not one). It goes into the SQL text, never as a parameter, so it is cleaned here.
const listSize = (limit) => Math.min(Math.max(Math.trunc(Number(limit)) || 24, 1), 120);

// The runs of a department (Locked or Finalised months; Open months have no row), newest month first, bounded. -> [{ month, status }]. No amount.
export async function listPeriodsOfDepartment(departmentId, limit = 24, conn = db) {
  const [rows] = await conn.execute(`SELECT period_month, status FROM payroll_periods WHERE department_id = ? ORDER BY period_month DESC LIMIT ${listSize(limit)}`, [departmentId]);
  return rows.map((r) => ({ month: r.period_month, status: r.status }));
}

// The runs of every department of an organization, newest month first (a month's departments in department order), bounded.
// -> [{ departmentId, month, status }]. No amount.
export async function listPeriodsOfOrganization(organizationId, limit = 24, conn = db) {
  const [rows] = await conn.execute(
    `SELECT department_id, period_month, status FROM payroll_periods WHERE organization_id = ? ORDER BY period_month DESC, department_id LIMIT ${listSize(limit)}`,
    [organizationId],
  );
  return rows.map((r) => ({ departmentId: Number(r.department_id), month: r.period_month, status: r.status }));
}

// Another Locked month of the department (used by the pre-check), or null.
export async function anyLockedFor(departmentId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM payroll_periods WHERE department_id = ? AND status = 'LOCKED' ORDER BY period_month LIMIT 1`, [departmentId]);
  return rows[0] ? toPeriod(rows[0]) : null;
}

// Append-only history. No amount, ever.
export async function insertEvent({ periodId, campusId, organizationId, departmentId, month, event, actorId, reason = null }, conn) {
  await conn.execute(
    "INSERT INTO payroll_period_events (period_id, campus_id, organization_id, department_id, period_month, event, actor_id, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [periodId, campusId, organizationId, departmentId, month, event, actorId, reason],
  );
}

// The guard's range reads (FOR SHARE, like findPeriodForShare): the earliest Locked/Finalised month of an organization (any of its departments), or of any
// organization of a campus, with period_month in [fromMonth, toMonth] ('YYYY-MM'), or null. A range read also blocks a start of a month inside it until the
// caller commits.
export async function findPeriodInRangeForShare(organizationId, fromMonth, toMonth, conn) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM payroll_periods WHERE organization_id = ? AND period_month BETWEEN ? AND ? ORDER BY period_month LIMIT 1 FOR SHARE`,
    [organizationId, fromMonth, toMonth],
  );
  return rows[0] ? toPeriod(rows[0]) : null;
}

export async function findCampusPeriodInRangeForShare(campusId, fromMonth, toMonth, conn) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM payroll_periods WHERE campus_id = ? AND period_month BETWEEN ? AND ? ORDER BY period_month LIMIT 1 FOR SHARE`,
    [campusId, fromMonth, toMonth],
  );
  return rows[0] ? toPeriod(rows[0]) : null;
}

// Every Locked/Finalised month of ONE department with period_month in [fromMonth, toMonth] ('YYYY-MM'), oldest first, at most 120 (ten years): the rows the
// guard needs to tell whether a person's paying department of a month is closed. A locking read (FOR SHARE), like the other guard reads.
// Fails CLOSED: one row more than the cap is read, and more than 120 months is an error (the caller's write is refused), never a silently shortened list.
const DEPARTMENT_PERIODS_CAP = 120;

export async function listDepartmentPeriodsInRangeForShare(departmentId, fromMonth, toMonth, conn) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM payroll_periods WHERE department_id = ? AND period_month BETWEEN ? AND ? ORDER BY period_month LIMIT ${DEPARTMENT_PERIODS_CAP + 1} FOR SHARE`,
    [departmentId, fromMonth, toMonth],
  );
  if (rows.length > DEPARTMENT_PERIODS_CAP) throw new Error(`More than ${DEPARTMENT_PERIODS_CAP} payroll months of one department to check in one range. Nothing was changed.`);
  return rows.map(toPeriod);
}

// Where an employee worked over [from, to] ('YYYY-MM-DD'): every effective-dated assignment overlapping the range, clipped to it ->
// [{ assignmentId, employeeId, departmentId, organizationId, from, to }]. `owner` is { employeeId } (one term) or { employmentId } (every term of the
// employment). Ordered by the start of the span, then by assignment id.
export async function assignmentSpansOf(owner, from, to, conn) {
  const byEmployment = owner.employmentId != null;
  const ownerSql = byEmployment ? "a.employee_id IN (SELECT e.id FROM employees e WHERE e.employment_id = ?)" : "a.employee_id = ?";
  const [rows] = await conn.execute(
    `SELECT a.id, a.employee_id, a.department_id, a.organization_id,
            DATE_FORMAT(GREATEST(a.effective_from, CAST(? AS DATE)), '%Y-%m-%d') AS span_from,
            DATE_FORMAT(LEAST(COALESCE(a.effective_to, CAST('9999-12-31' AS DATE)), CAST(? AS DATE)), '%Y-%m-%d') AS span_to
       FROM employment_assignments a
      WHERE ${ownerSql} AND a.effective_from <= ? AND (a.effective_to IS NULL OR a.effective_to >= ?)
      ORDER BY span_from, a.id LIMIT 500`,
    [from, to, byEmployment ? owner.employmentId : owner.employeeId, to, from],
  );
  return rows.map((r) => ({
    assignmentId: Number(r.id),
    employeeId: Number(r.employee_id),
    departmentId: Number(r.department_id),
    organizationId: Number(r.organization_id),
    from: r.span_from,
    to: r.span_to,
  }));
}

// 'YYYY-MM' -> { first, last } of the month; a bad month is a programming error here (the guard checks its dates first).
function boundsOf(month) {
  const bounds = monthBoundsOf(month);
  if (!bounds) throw new Error("Invalid payroll month.");
  return bounds;
}

// Whether `departmentId` is the PAYING department of `month` ('YYYY-MM') for at least one term of the owner ({ employeeId } one term, { employmentId } every
// term of the employment): the department of the assignment on the last day the term is employed in that month (payrollPayingDepartment). A plain read
// (no lock): it reads assignments and terms, not payroll_periods.
export async function isPayingDepartmentOf(owner, departmentId, month, conn) {
  const bounds = boundsOf(month);
  const byEmployment = owner.employmentId != null;
  const [rows] = await conn.execute(
    `SELECT 1 AS paid FROM employees e JOIN employments m ON m.id = e.employment_id
      WHERE ${byEmployment ? "e.employment_id = ?" : "e.id = ?"} AND ${payingDepartmentSql("e", "m")} = ?
      LIMIT 1`,
    [byEmployment ? owner.employmentId : owner.employeeId, ...payingDepartmentParams(bounds), departmentId],
  );
  return rows.length > 0;
}

// COLUMNS with the payroll_periods alias `p`, for a read that joins another table with the same column names.
const P_COLUMNS = `p.id, p.campus_id, p.organization_id, p.department_id, p.period_month, p.status, p.started_by,
       DATE_FORMAT(p.started_at, '%Y-%m-%d %H:%i:%s') AS started_at, p.job_state, p.employees_total, p.employees_done, p.job_error, p.cancel_requested`;

// The roster guard's read (a locking read, like the other guard reads): the first Locked/Finalised period of `month` ('YYYY-MM') whose department is the
// roster department itself OR the paying department of a term ASSIGNED to the roster department on some day of the month, or null.
// The people come from employment_assignments, not roster_entries: the guard runs before the write, so a save adding someone's FIRST entry of the month must
// already see them (anyone the roster may hold has an assignment to the department that month; rosterService refuses a cell with none).
// One statement: the derived list `d` holds the candidate department ids (the roster department, and each assigned term's paying department, worked out
// once); it is joined to payroll_periods on its unique key (department_id, period_month) with STRAIGHT_JOIN, so each candidate is one key lookup, and
// FOR SHARE OF p locks only those period rows (or the key gap where a candidate has none, which holds off a start of that department and month).
// FORCE INDEX is what makes that a guarantee: a locking read locks every row it SCANS, and on a small table the optimizer prefers a hash join over a full scan
// of p (seen on MySQL 8.0.41 with two rows: S locks on every row of the table), which would hold off the start of EVERY department while a roster save is open.
export async function findRosterMonthPeriodForShare(departmentId, month, conn) {
  const bounds = boundsOf(month);
  const [rows] = await conn.execute(
    `SELECT ${P_COLUMNS}
       FROM (SELECT CAST(? AS UNSIGNED) AS department_id
             UNION
             SELECT ${payingDepartmentSql("e", "m")} AS department_id
               FROM employees e JOIN employments m ON m.id = e.employment_id
              WHERE e.id IN (SELECT a.employee_id FROM employment_assignments a
                              WHERE a.department_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, CAST('9999-12-31' AS DATE)) >= ?)) d
       STRAIGHT_JOIN payroll_periods p FORCE INDEX (uk_payroll_periods_dept_month) ON p.department_id = d.department_id AND p.period_month = ?
      ORDER BY d.department_id LIMIT 1 FOR SHARE OF p`,
    // In text order: the roster department, the fragment's three, the assignments' department and month bounds (last, first), then the month.
    [departmentId, ...payingDepartmentParams(bounds), departmentId, bounds.last, bounds.first, month],
  );
  return rows[0] ? toPeriod(rows[0]) : null;
}

// ---- The organization's calendar (owner decision 2026-11-26: the calendar is PER ORGANIZATION) ----------------------------------------------------------
// A holiday of organization A changes the days of everyone who was in A on that day, and a person who moved from A to B in the month is paid by B's department
// but has some days read under A's calendar (rules/day-organizations.js). So a change to A's calendar must also be refused while a department of ANOTHER
// organization that pays such a person is Locked or Finalised. The guard does it in two reads: the locking read below finds the other organizations' periods
// of the months, and isAnyDepartmentPayingOrganizationDays says whether one of those departments pays someone who was in the organization.

// A cap like the department read's: a range with more rows than this is an error (the caller's write is refused), never a silently shortened list.
const OTHER_PERIODS_CAP = 1000;

// Every Locked/Finalised period of the campus's OTHER organizations with period_month in [fromMonth, toMonth] ('YYYY-MM'), oldest month first. The
// organization's own periods are the guard's first read (findPeriodInRangeForShare). A locking read (FOR SHARE) like the other guard reads, so a start
// in progress is waited for and a start after it is held off until the caller commits; FORCE INDEX keeps it on idx_payroll_periods_campus (a locking read locks
// every row it scans, and on a small table the optimizer would otherwise scan the whole table).
export async function listOtherOrganizationPeriodsInRangeForShare(organizationId, fromMonth, toMonth, conn) {
  const organization = await findOrganization(organizationId, conn);
  if (!organization) return [];
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM payroll_periods FORCE INDEX (idx_payroll_periods_campus)
      WHERE campus_id = ? AND period_month BETWEEN ? AND ? AND organization_id <> ?
      ORDER BY period_month, department_id LIMIT ${OTHER_PERIODS_CAP + 1} FOR SHARE`,
    [organization.campusId, fromMonth, toMonth, organizationId],
  );
  if (rows.length > OTHER_PERIODS_CAP) throw new Error(`More than ${OTHER_PERIODS_CAP} payroll months of other organizations to check in one range. Nothing was changed.`);
  return rows.map(toPeriod);
}

// Whether one of `departmentIds` is the PAYING department of `month` ('YYYY-MM') for a term that has an assignment to `organizationId` on some day of
// [from, to] ('YYYY-MM-DD', inside the month). A plain read (no lock): it reads terms and assignments, not payroll_periods.
export async function isAnyDepartmentPayingOrganizationDays(departmentIds, organizationId, month, from, to, conn) {
  if (departmentIds.length === 0) return false;
  const bounds = boundsOf(month);
  const [rows] = await conn.execute(
    `SELECT 1 AS org_paid FROM employees e JOIN employments m ON m.id = e.employment_id
      WHERE ${termWindowSql("e", "m")}
        AND e.id IN (SELECT a.employee_id FROM employment_assignments a
                      WHERE a.organization_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, CAST('9999-12-31' AS DATE)) >= ?)
        AND ${payingDepartmentSql("e", "m")} IN (${departmentIds.map(() => "?").join(", ")})
      LIMIT 1`,
    // In text order: the term window's five, the organization and the day range (last, first), the fragment's three, then the departments.
    [...termWindowParams(bounds), organizationId, to, from, ...payingDepartmentParams(bounds), ...departmentIds],
  );
  return rows.length > 0;
}
