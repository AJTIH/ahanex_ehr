import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only for employee_scheduled_terms (migration 0047). DATE columns are read as 'YYYY-MM-DD' text.
const COLUMNS = `id, campus_id, employee_id, action, category_id, DATE_FORMAT(term_start, '%Y-%m-%d') AS term_start, status, approved_by,
       result_employee_id, reason`;

export async function insert(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO employee_scheduled_terms (campus_id, employee_id, action, category_id, term_start, approved_by, approved_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), ?)`,
    [d.campusId, d.employeeId, d.action, d.categoryId, d.termStart, d.approvedBy, d.approvedBy],
  );
  return result.insertId;
}

// One row, locked for the rest of the caller's transaction.
export async function getForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM employee_scheduled_terms WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

// The manual path (a renewal / "mark as left" done by hand) retires the PENDING row of that term. `exceptId` keeps the row the
// worker is executing right now (it ends in markDone). Returns how many rows were cancelled.
export async function cancelPendingForTerm(employeeId, reason, conn = db, { exceptId = null, cancelledBy = null } = {}) {
  const params = [reason, cancelledBy, employeeId];
  let sql = "UPDATE employee_scheduled_terms SET status = 'CANCELLED', reason = ?, cancelled_by = ?, cancelled_at = UTC_TIMESTAMP(3) WHERE employee_id = ? AND status = 'PENDING'";
  if (exceptId !== null && exceptId !== undefined) {
    sql += " AND id <> ?";
    params.push(exceptId);
  }
  const [result] = await conn.execute(sql, params);
  return result.affectedRows;
}

// PENDING rows whose start day has come, oldest first. Bounded: the worker takes the rest on its next run.
export async function listDue(today, campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM employee_scheduled_terms WHERE status = 'PENDING' AND campus_id = ? AND term_start <= ? ORDER BY term_start, id LIMIT 500`,
    [campusId, today],
  );
  return rows;
}

export async function markDone(id, resultEmployeeId, conn = db) {
  const [result] = await conn.execute("UPDATE employee_scheduled_terms SET status = 'DONE', result_employee_id = ?, executed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'PENDING'", [resultEmployeeId, id]);
  return result.affectedRows === 1;
}

export async function markFailed(id, reason, conn = db) {
  const [result] = await conn.execute("UPDATE employee_scheduled_terms SET status = 'FAILED', reason = ?, executed_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'PENDING'", [reason, id]);
  return result.affectedRows === 1;
}

export async function markCancelled(id, { reason, cancelledBy = null }, conn = db) {
  const [result] = await conn.execute(
    "UPDATE employee_scheduled_terms SET status = 'CANCELLED', reason = ?, cancelled_by = ?, cancelled_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'PENDING'",
    [reason, cancelledBy, id],
  );
  return result.affectedRows === 1;
}

// The newest PENDING or FAILED row of each given term (for the Renewals page). Callers pass one page of ids. `scope` is { sql, params }
// over e.organization_id / a.department_id (the user's data scope, applied in SQL).
export async function latestForTerms(campusId, ids, scope, conn = db) {
  if (!ids.length) return [];
  const [rows] = await conn.query(
    `SELECT s.id, s.employee_id, s.action, DATE_FORMAT(s.term_start, '%Y-%m-%d') AS term_start, s.status, s.reason, u.display_name AS approved_by_name
       FROM employee_scheduled_terms s
       JOIN users u ON u.id = s.approved_by
       JOIN employees e ON e.id = s.employee_id
       LEFT JOIN employment_assignments a ON a.id = (
         SELECT x.id FROM employment_assignments x WHERE x.employee_id = e.id ORDER BY (x.effective_to IS NULL) DESC, x.effective_from DESC, x.id DESC LIMIT 1)
      WHERE s.campus_id = ? AND s.employee_id IN (?) AND s.status IN ('PENDING', 'FAILED') AND ${scope.sql}
      ORDER BY s.id DESC
      LIMIT 500`,
    [campusId, ids, ...scope.params],
  );
  return rows;
}
