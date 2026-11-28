import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules, no rights. The writes and the single-request reads of the two request tables (migration 0083): `kind` is 'regularization' (attendance_regularizations)
// or 'oneHour' (one_hour_permissions); both share the status, approval and cancel columns. DATE columns come back as 'YYYY-MM-DD' text, TIME columns as 'HH:MM', ids as
// numbers. Employees are identified by Emp No only: the internal employments.emp_id is never selected. The sheets' reads are in attendanceRequestRepository.js.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const TIME = (column) => `TIME_FORMAT(${column}, '%H:%i')`;
const TS = (column) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s.000Z')`;
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");

const TABLES = {
  regularization: { table: "attendance_regularizations", date: "shift_date", no: "request_no", year: "request_year" },
  oneHour: { table: "one_hour_permissions", date: "permission_date", no: "permission_no", year: "permission_year" },
};
const tableOf = (kind) => {
  const t = TABLES[kind];
  if (!t) throw new Error(`attendance request: unknown kind ${kind}`);
  return t;
};

function toRequest(kind, r) {
  const t = tableOf(kind);
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    no: Number(r[t.no]),
    year: Number(r[t.year]),
    employmentId: Number(r.employment_id),
    employeeId: Number(r.employee_id),
    organizationId: Number(r.organization_id),
    departmentId: r.department_id == null ? null : Number(r.department_id),
    date: r.the_date,
    reason: r.reason,
    status: r.status,
    nthInYear: Number(r.nth_in_year),
    nthInMonth: Number(r.nth_in_month),
    approvalRequestId: r.approval_request_id == null ? null : Number(r.approval_request_id),
    requestStatus: r.request_status ?? null, // the approval request's own status
    appliedBy: Number(r.applied_by),
    submittedAt: r.submitted_at,
    decidedAt: r.decided_at ?? null,
    cancelledAt: r.cancelled_at ?? null,
    cancelReason: r.cancel_reason ?? null,
    ...(kind === "regularization"
      ? { approvalKind: r.approval_kind, missing: r.missing, claimedIn: r.claimed_in ?? null, claimedOut: r.claimed_out ?? null }
      : { shiftEnd: r.shift_end, permittedFrom: r.permitted_from, permittedTo: r.permitted_to }),
  };
}

const requestColumns = (kind) => {
  const t = tableOf(kind);
  const extra =
    kind === "regularization"
      ? `x.approval_kind, x.missing, ${TIME("x.claimed_in")} AS claimed_in, ${TIME("x.claimed_out")} AS claimed_out`
      : `${TIME("x.shift_end")} AS shift_end, ${TIME("x.permitted_from")} AS permitted_from, ${TIME("x.permitted_to")} AS permitted_to`;
  return `x.id, x.campus_id, x.${t.no}, x.${t.year}, x.employment_id, x.employee_id, x.organization_id, x.department_id, ${DAY(`x.${t.date}`)} AS the_date, x.reason, x.status,
          x.nth_in_year, x.nth_in_month, x.approval_request_id, x.applied_by, ${TS("x.submitted_at")} AS submitted_at, ${TS("x.decided_at")} AS decided_at, ${TS("x.cancelled_at")} AS cancelled_at,
          x.cancel_reason, ${extra}, (SELECT r.status FROM approval_requests r WHERE r.id = x.approval_request_id) AS request_status`;
};

// row: { campusId, no, year, employmentId, employeeId, organizationId, departmentId, shiftDate, missing, claimedIn, claimedOut, reason, approvalKind, nthInYear, nthInMonth, appliedBy }
export async function insertRegularization(row, conn) {
  const [result] = await conn.execute(
    `INSERT INTO attendance_regularizations (campus_id, request_no, request_year, employment_id, employee_id, organization_id, department_id, shift_date, missing, claimed_in, claimed_out,
       reason, status, approval_kind, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)`,
    [row.campusId, row.no, row.year, row.employmentId, row.employeeId, row.organizationId, row.departmentId ?? null, row.shiftDate, row.missing, row.claimedIn || null, row.claimedOut || null, row.reason, row.approvalKind, row.nthInYear, row.nthInMonth, row.appliedBy],
  );
  return Number(result.insertId);
}

// row: { campusId, no, year, employmentId, employeeId, organizationId, departmentId, permissionDate, shiftEnd, permittedFrom, permittedTo, reason, nthInYear, nthInMonth, appliedBy }
export async function insertPermission(row, conn) {
  const [result] = await conn.execute(
    `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, department_id, permission_date, shift_end, permitted_from, permitted_to,
       reason, status, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
    [row.campusId, row.no, row.year, row.employmentId, row.employeeId, row.organizationId, row.departmentId ?? null, row.permissionDate, row.shiftEnd, row.permittedFrom, row.permittedTo, row.reason, row.nthInYear, row.nthInMonth, row.appliedBy],
  );
  return Number(result.insertId);
}

export async function getRequest(kind, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${requestColumns(kind)} FROM ${tableOf(kind).table} x WHERE x.id = ? LIMIT 1`, [id]);
  return rows[0] ? toRequest(kind, rows[0]) : null;
}

export async function getRequestForUpdate(kind, id, conn) {
  const [rows] = await conn.execute(`SELECT ${requestColumns(kind)} FROM ${tableOf(kind).table} x WHERE x.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ? toRequest(kind, rows[0]) : null;
}

export async function setApprovalRequest(kind, id, requestId, conn) {
  await conn.execute(`UPDATE ${tableOf(kind).table} SET approval_request_id = ? WHERE id = ?`, [requestId, id]);
}

// changes: { decided?: boolean, cancelledAt?: boolean, cancelledBy?: number, cancelReason?: string }
export async function setStatus(kind, id, status, changes = {}, conn) {
  await conn.execute(
    `UPDATE ${tableOf(kind).table} SET status = ?, decided_at = IF(?, CURRENT_TIMESTAMP(3), decided_at), cancelled_at = IF(?, CURRENT_TIMESTAMP(3), cancelled_at),
            cancelled_by = COALESCE(?, cancelled_by), cancel_reason = COALESCE(?, cancel_reason) WHERE id = ?`,
    [status, changes.decided ? 1 : 0, changes.cancelledAt ? 1 : 0, changes.cancelledBy ?? null, changes.cancelReason ?? null, id],
  );
}

// What the approval engine needs to know about a request (its subject): who and where, the employee's category, the login linked to the person and a one-line summary
// for the inbox (Emp No, never the Emp ID; no reason).
export async function getRequestSubject(kind, id, conn = db) {
  const t = tableOf(kind);
  const label = kind === "regularization" ? "Missed punch" : "One hour";
  const [rows] = await conn.execute(
    `SELECT x.id, x.campus_id, x.employee_id, x.department_id, x.organization_id, e.employment_category_id, u.id AS user_id,
            CONCAT('Emp No ', e.employee_no, ' - ', p.full_name, ' - ${label} ', DATE_FORMAT(x.${t.date}, '%d %b')) AS summary_text
       FROM ${t.table} x
       JOIN employees e ON e.id = x.employee_id
       JOIN persons p ON p.id = e.person_id
       LEFT JOIN users u ON u.person_id = e.person_id
      WHERE x.id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

// The employee's LIVE requests (waiting or approved) with a date in [from, to]: [{ date, status }], for the limits. The caller locks the employment first.
export async function listLive(kind, employmentId, from, to, conn = db) {
  const t = tableOf(kind);
  const [rows] = await conn.execute(
    `SELECT ${DAY(t.date)} AS the_date, status FROM ${t.table} WHERE employment_id = ? AND status IN ('PENDING', 'APPROVED') AND ${t.date} BETWEEN ? AND ? ORDER BY ${t.date} LIMIT 400`,
    [employmentId, from, to],
  );
  return rows.map((r) => ({ date: r.the_date, status: r.status }));
}

// One page of the employee's own requests of one kind, newest first, optionally the dates of one calendar year.
export async function listMine(kind, employmentId, { year = null, limit = 25, offset = 0 } = {}, conn = db) {
  const t = tableOf(kind);
  const where = year ? `x.employment_id = ? AND x.${t.date} BETWEEN ? AND ?` : "x.employment_id = ?";
  const params = year ? [employmentId, `${year}-01-01`, `${year}-12-31`] : [employmentId];
  const size = Math.min(Math.max(Math.trunc(Number(limit)) || 25, 1), 100);
  const skip = Math.max(Math.trunc(Number(offset)) || 0, 0);
  const [rows] = await conn.execute(`SELECT ${requestColumns(kind)} FROM ${t.table} x WHERE ${where} ORDER BY x.${t.date} DESC, x.id DESC LIMIT ${size} OFFSET ${skip}`, params);
  return rows.map((r) => toRequest(kind, r));
}

export async function countMine(kind, employmentId, { year = null } = {}, conn = db) {
  const t = tableOf(kind);
  const where = year ? `employment_id = ? AND ${t.date} BETWEEN ? AND ?` : "employment_id = ?";
  const params = year ? [employmentId, `${year}-01-01`, `${year}-12-31`] : [employmentId];
  const [rows] = await conn.execute(`SELECT COUNT(*) AS n FROM ${t.table} WHERE ${where}`, params);
  return Number(rows[0].n);
}

export async function listYears(kind, employmentId, conn = db) {
  const t = tableOf(kind);
  const [rows] = await conn.execute(`SELECT DISTINCT YEAR(${t.date}) AS y FROM ${t.table} WHERE employment_id = ? ORDER BY y DESC LIMIT 30`, [employmentId]);
  return rows.map((r) => Number(r.y));
}

// Where each request is waiting: Map approvalRequestId -> { stageName, held, approverNames } for the requests whose approval is still at a step (the lowest ACTIVE or HELD
// stage; a HELD stage has nobody to ask).
export async function listWaitingSteps(requestIds, conn = db) {
  const ids = [...new Set((requestIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const steps = new Map();
  if (ids.length === 0) return steps;
  const [rows] = await conn.execute(
    `SELECT s.request_id, s.name AS stage_name, s.status, u.display_name
       FROM approval_request_stages s
       LEFT JOIN approval_assignments g ON g.request_stage_id = s.id AND g.status = 'PENDING'
       LEFT JOIN users u ON u.id = g.user_id
      WHERE s.request_id IN (${marks(ids.length)}) AND s.status IN ('ACTIVE', 'HELD')
        AND s.stage_no = (SELECT MIN(x.stage_no) FROM approval_request_stages x WHERE x.request_id = s.request_id AND x.status IN ('ACTIVE', 'HELD'))
      ORDER BY s.request_id, u.display_name LIMIT 2000`,
    ids,
  );
  for (const r of rows) {
    const step = steps.get(Number(r.request_id)) ?? { stageName: r.stage_name, held: r.status === "HELD", approverNames: [] };
    if (r.display_name && step.approverNames.length < 5) step.approverNames.push(r.display_name);
    steps.set(Number(r.request_id), step);
  }
  return steps;
}
