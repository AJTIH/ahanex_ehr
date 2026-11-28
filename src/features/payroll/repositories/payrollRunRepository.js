import "server-only";
import { db } from "@/lib/db/mysql";
import { monthBoundsOf } from "@/features/payroll/rules/month";
import { payingDepartmentParams, payingDepartmentSql, termWindowParams, termWindowSql } from "@/features/payroll/repositories/payrollPayingDepartment";

// SQL only. The per-employee snapshot of a payroll run (payroll_run_lines / payroll_run_line_items) and the reads the calculation needs.
// Money stays the DECIMAL string the pool returns; DATE columns are read as 'YYYY-MM-DD' text. Every list is bounded.
// An OK line has no note or only the loss-of-pay note, so "include again" can restore OK / EXCEPTION from it (setExcluded).
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const FOREVER = "CAST('9999-12-31' AS DATE)";
const MAX_EMPLOYEES = 500;
const MAX_PAGE_SIZE = 100;
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");
const clamp = (value, min, max, fallback) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
};

// Terms (employees rows) PAID by the department in the month (design-hr-payroll-by-department 4.3: one line per term, in the run of the department of
// its assignment on the last day it is employed in the month): the term and its employment overlap the month, the term has an assignment to the
// department overlapping the month (narrows the candidates through idx_employment_assignments_department; the paying assignment is always one of them),
// and its paying department (payrollPayingDepartment, the one shared fragment) is the department. A term that is no longer ACTIVE ends on its leaving
// day, else its term end (as the pay lines read it, wage payLineRules.readEnd). A term with no paying department (no assignment on any day it is employed
// in the month) yields NULL, which equals no department: it is in no run, as the pre-check also leaves it out.
const EMPLOYEES_FROM = `FROM employees e
  JOIN employments m ON m.id = e.employment_id
  WHERE ${termWindowSql("e", "m")}
    AND EXISTS (SELECT 1 FROM employment_assignments a
                 WHERE a.employee_id = e.id AND a.department_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?)
    AND ${payingDepartmentSql("e", "m")} = ?`;
// In text order: the term window (five), the assignment (department, last, first), the fragment's three, department.
const employeeParams = (departmentId, { first, last }) => [...termWindowParams({ first, last }), departmentId, last, first, ...payingDepartmentParams({ first, last }), departmentId];

function toEmployee(row) {
  return {
    employeeId: Number(row.id),
    employmentId: Number(row.employment_id),
    campusId: Number(row.campus_id),
    status: row.status,
    termStart: row.term_start,
    termEnd: row.term_end ?? null,
    leftOn: row.left_on ?? null,
    startedOn: row.started_on,
    endedOn: row.ended_on ?? null,
  };
}

function boundsOf(month) {
  const bounds = monthBoundsOf(month);
  if (!bounds) throw new Error("Invalid payroll month.");
  return bounds;
}

// One keyset page of the department's paying terms: id > afterEmployeeId, by id. `month` is 'YYYY-MM'.
export async function listEmployeesForDepartment({ departmentId, month, afterEmployeeId = 0, limit = 100 }, conn = db) {
  const bounds = boundsOf(month);
  const [rows] = await conn.execute(
    `SELECT e.id, e.employment_id, e.campus_id, e.status, ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end, ${DAY("e.left_on")} AS left_on,
            ${DAY("m.started_on")} AS started_on, ${DAY("m.ended_on")} AS ended_on
       ${EMPLOYEES_FROM} AND e.id > ?
      ORDER BY e.id LIMIT ${clamp(limit, 1, MAX_EMPLOYEES, 100)}`,
    [...employeeParams(departmentId, bounds), Number(afterEmployeeId) || 0],
  );
  return rows.map(toEmployee);
}

export async function countEmployeesForDepartment({ departmentId, month }, conn = db) {
  const [rows] = await conn.execute(`SELECT COUNT(*) AS n ${EMPLOYEES_FROM}`, employeeParams(departmentId, boundsOf(month)));
  return Number(rows[0]?.n ?? 0);
}

// The effective-dated assignments of one term overlapping [from, to], clipped to it (like payrollPeriodRepository.assignmentSpansOf, with the row id).
// -> [{ assignmentId, departmentId, organizationId, from, to }] by start.
export async function assignmentSpans(employeeId, from, to, conn = db) {
  const [rows] = await conn.execute(
    `SELECT a.id, a.department_id, a.organization_id,
            DATE_FORMAT(GREATEST(a.effective_from, CAST(? AS DATE)), '%Y-%m-%d') AS span_from,
            DATE_FORMAT(LEAST(COALESCE(a.effective_to, ${FOREVER}), CAST(? AS DATE)), '%Y-%m-%d') AS span_to
       FROM employment_assignments a
      WHERE a.employee_id = ? AND a.effective_from <= ? AND COALESCE(a.effective_to, ${FOREVER}) >= ?
      ORDER BY span_from, a.id LIMIT 100`,
    [from, to, employeeId, to, from],
  );
  return rows.map((r) => ({ assignmentId: Number(r.id), departmentId: Number(r.department_id), organizationId: Number(r.organization_id), from: r.span_from, to: r.span_to }));
}

// Map payHeadId -> 'FIXED' | 'VARIABLE' (pay_heads.nature).
export async function listHeadNatures(payHeadIds, conn = db) {
  const ids = [...new Set(payHeadIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(`SELECT id, nature FROM pay_heads WHERE id IN (${marks(ids.length)})`, ids);
  return new Map(rows.map((r) => [Number(r.id), r.nature]));
}

// Every attendance code a day of UNPAID leave (leave_types.is_paid = 0) of the campus can show: the type's code and its three attendance codes.
export async function listUnpaidLeaveCodes(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT code, attendance_code, half_day_code, half_day_no_punch_code FROM leave_types WHERE campus_id = ? AND is_paid = 0 LIMIT 200",
    [campusId],
  );
  const codes = new Set();
  for (const r of rows) for (const code of [r.code, r.attendance_code, r.half_day_code, r.half_day_no_punch_code]) if (code) codes.add(code);
  return [...codes];
}

// One line per term per period. A repeated insert (a resumed chunk) is a no-op and answers null, so its items are not written twice.
// The duplicate is caught on the UNIQUE (period_id, employee_id) key only (MySQL rolls back just that statement, not the transaction).
export async function insertLine(line, conn = db) {
  try {
    return await insertLineRow(line, conn);
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") return null;
    throw error;
  }
}

async function insertLineRow(line, conn) {
  const [result] = await conn.execute(
    `INSERT INTO payroll_run_lines (period_id, employee_id, employment_id, assignment_id, days_in_period, paid_days, lop_days, gross, deductions, net, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      line.periodId,
      line.employeeId,
      line.employmentId,
      line.assignmentId ?? null,
      line.daysInPeriod,
      String(line.paidDays),
      String(line.lopDays),
      line.gross,
      line.deductions,
      line.net,
      line.status,
      line.note ?? null,
    ],
  );
  return Number(result.insertId);
}

export async function insertItems(runLineId, items, conn = db) {
  if (!items || items.length === 0) return;
  const values = items.flatMap((item) => [runLineId, item.payHeadId, String(item.headName).slice(0, 120), item.kind, item.amount]);
  await conn.execute(`INSERT INTO payroll_run_line_items (run_line_id, pay_head_id, head_name, kind, amount) VALUES ${items.map(() => "(?, ?, ?, ?, ?)").join(", ")}`, values);
}

export async function deleteLinesOfPeriod(periodId, conn = db) {
  await conn.execute("DELETE i FROM payroll_run_line_items i JOIN payroll_run_lines l ON l.id = i.run_line_id WHERE l.period_id = ?", [periodId]);
  await conn.execute("DELETE FROM payroll_run_lines WHERE period_id = ?", [periodId]);
}

// The highest employee id already calculated in the period (the job's resume point), or 0.
export async function lastEmployeeIdOfPeriod(periodId, conn = db) {
  const [rows] = await conn.execute("SELECT COALESCE(MAX(employee_id), 0) AS last_id FROM payroll_run_lines WHERE period_id = ?", [periodId]);
  return Number(rows[0]?.last_id ?? 0);
}

// How many lines the period holds (the job's employees_done: counted, so a resumed or repeated chunk never counts an employee twice).
export async function countLinesOfPeriod(periodId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM payroll_run_lines WHERE period_id = ?", [periodId]);
  return Number(rows[0]?.n ?? 0);
}

function toRunLine(r) {
  return {
    id: Number(r.id),
    employeeId: Number(r.employee_id),
    employmentId: Number(r.employment_id),
    empNo: String(r.employee_no),
    fullName: r.full_name,
    daysInPeriod: Number(r.days_in_period),
    paidDays: String(r.paid_days),
    lopDays: String(r.lop_days),
    gross: r.gross,
    deductions: r.deductions,
    net: r.net,
    status: r.status,
    note: r.note ?? null,
    excludeReason: r.exclude_reason ?? null,
  };
}

// One page of lines by Emp No (employees.employee_no only; never the internal Emp ID). -> { rows, total, page, pageSize }
export async function listLinesPage(periodId, { page = 1, pageSize = 50 } = {}, conn = db) {
  const size = clamp(pageSize, 1, MAX_PAGE_SIZE, 50);
  const current = clamp(page, 1, 100_000, 1);
  const [rows] = await conn.execute(
    `SELECT l.id, l.employee_id, l.employment_id, e.employee_no, p.full_name, l.days_in_period, l.paid_days, l.lop_days, l.gross, l.deductions, l.net,
            l.status, l.note, l.exclude_reason
       FROM payroll_run_lines l JOIN employees e ON e.id = l.employee_id JOIN persons p ON p.id = e.person_id
      WHERE l.period_id = ?
      ORDER BY e.employee_no, l.id LIMIT ${size} OFFSET ${(current - 1) * size}`,
    [periodId],
  );
  const [[count]] = await conn.execute("SELECT COUNT(*) AS n FROM payroll_run_lines WHERE period_id = ?", [periodId]);
  return { rows: rows.map(toRunLine), total: Number(count.n), page: current, pageSize: size };
}

// `forUpdate` makes it a locking read: it returns the latest COMMITTED row and waits for a writer, instead of the transaction's read view (REPEATABLE READ fixes the
// view at the first plain read, so a second plain read in the same transaction cannot see what another request committed in between).
export async function findLine(lineId, conn = db, { forUpdate = false } = {}) {
  const [rows] = await conn.execute(`SELECT id, period_id, employee_id, status, note, exclude_reason FROM payroll_run_lines WHERE id = ? LIMIT 1${forUpdate ? " FOR UPDATE" : ""}`, [lineId]);
  const r = rows[0];
  return r ? { id: Number(r.id), periodId: Number(r.period_id), employeeId: Number(r.employee_id), status: r.status, note: r.note ?? null, excludeReason: r.exclude_reason ?? null } : null;
}

// A reason excludes the line; null includes it again: OK when it has no note or only the loss-of-pay note ("2 loss-of-pay day(s)", the only note an
// OK line carries), otherwise EXCEPTION.
const OK_NOTE_SQL = "(note IS NULL OR note REGEXP '^[0-9]+([.]5)? loss-of-pay day[(]s[)]$')";
export async function setExcluded(lineId, reason, conn = db) {
  if (reason) {
    await conn.execute("UPDATE payroll_run_lines SET status = 'EXCLUDED', exclude_reason = ? WHERE id = ?", [reason, lineId]);
    return;
  }
  await conn.execute(`UPDATE payroll_run_lines SET status = IF(${OK_NOTE_SQL}, 'OK', 'EXCEPTION'), exclude_reason = NULL WHERE id = ?`, [lineId]);
}

// Counts per status and the totals of the lines that are paid (EXCLUDED lines are left out of the money), as DECIMAL strings.
export async function summary(periodId, conn = db) {
  const [[r]] = await conn.execute(
    `SELECT COUNT(*) AS lines_total,
            COALESCE(SUM(status = 'OK'), 0) AS ok_count,
            COALESCE(SUM(status = 'EXCEPTION'), 0) AS exception_count,
            COALESCE(SUM(status = 'EXCLUDED'), 0) AS excluded_count,
            CAST(COALESCE(SUM(CASE WHEN status <> 'EXCLUDED' THEN gross END), 0) AS DECIMAL(14,2)) AS gross_total,
            CAST(COALESCE(SUM(CASE WHEN status <> 'EXCLUDED' THEN deductions END), 0) AS DECIMAL(14,2)) AS deductions_total,
            CAST(COALESCE(SUM(CASE WHEN status <> 'EXCLUDED' THEN net END), 0) AS DECIMAL(14,2)) AS net_total
       FROM payroll_run_lines WHERE period_id = ?`,
    [periodId],
  );
  return {
    lines: Number(r.lines_total),
    ok: Number(r.ok_count),
    exceptions: Number(r.exception_count),
    excluded: Number(r.excluded_count),
    gross: String(r.gross_total),
    deductions: String(r.deductions_total),
    net: String(r.net_total),
  };
}
