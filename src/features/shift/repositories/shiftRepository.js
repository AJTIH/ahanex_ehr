import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 500; // bounded list (rule 16); a campus has a few dozen shifts at most
const MATRIX_LIMIT = 1000; // a campus has hundreds of departments at most
// TIME columns are read as 'HH:MM' text (what the form and the validation use).
const T = (column) => `TIME_FORMAT(${column}, '%H:%i') AS ${column}`;
const COLUMNS = `id, campus_id, code, name, kind, ${T("start_time")}, ${T("end_time")}, crosses_midnight, ${T("break_start")}, ${T("break_end")},
  ${T("in_window_start")}, ${T("in_window_end")}, ${T("out_window_start")}, ${T("out_window_end")}, is_night_shift, is_active`;
// The row's change time as a text token ('2026-11-22T10:15:30.123Z'): what a screen loads is exactly what the next save compares.
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";

const like = (search) => `%${String(search).replace(/[\\%_]/g, "\\$&")}%`;
const flag = (value) => (value ? 1 : 0);

// A page of the campus's shifts (code order), each with how many departments are mapped. limit/offset are integers the service has clamped.
export async function listRows(campusId, { search = "", limit = 100, offset = 0 } = {}, conn = db) {
  const where = search ? "AND (code LIKE ? OR name LIKE ?)" : "";
  const params = search ? [campusId, like(search), like(search)] : [campusId];
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS}, (SELECT COUNT(*) FROM department_shifts ds WHERE ds.shift_id = shifts.id) AS department_count
       FROM shifts WHERE campus_id = ? ${where} ORDER BY code LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  return rows;
}

export async function countRows(campusId, { search = "" } = {}, conn = db) {
  const where = search ? "AND (code LIKE ? OR name LIKE ?)" : "";
  const params = search ? [campusId, like(search), like(search)] : [campusId];
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM shifts WHERE campus_id = ? ${where}`, params);
  return Number(row.n);
}

export async function getRow(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM shifts WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Locks the row until the caller's transaction ends, so the checks that follow (and the stale-save guard) cannot go stale.
export async function getRowForUpdate(id, conn) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS}, ${TOKEN} AS updated_token FROM shifts WHERE id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function listActive(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM shifts WHERE campus_id = ? AND is_active = 1 ORDER BY code LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function findByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM shifts WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ?? null;
}

export async function insertRow(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time, crosses_midnight, break_start, break_end,
       in_window_start, in_window_end, out_window_start, out_window_end, is_night_shift, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.code, d.name, d.kind, d.startTime, d.endTime, flag(d.crossesMidnight), d.breakStart, d.breakEnd,
      d.inWindowStart, d.inWindowEnd, d.outWindowStart, d.outWindowEnd, flag(d.isNightShift), d.createdBy],
  );
  return result.insertId;
}

export async function updateRow(id, d, conn = db) {
  await conn.execute(
    `UPDATE shifts SET name = ?, kind = ?, start_time = ?, end_time = ?, crosses_midnight = ?, break_start = ?, break_end = ?,
       in_window_start = ?, in_window_end = ?, out_window_start = ?, out_window_end = ?, is_night_shift = ?, is_active = ?, updated_by = ? WHERE id = ?`,
    [d.name, d.kind, d.startTime, d.endTime, flag(d.crossesMidnight), d.breakStart, d.breakEnd,
      d.inWindowStart, d.inWindowEnd, d.outWindowStart, d.outWindowEnd, flag(d.isNightShift), flag(d.isActive), d.updatedBy, id],
  );
}

export async function setActive(id, isActive, updatedBy, conn = db) {
  await conn.execute("UPDATE shifts SET is_active = ?, updated_by = ? WHERE id = ?", [flag(isActive), updatedBy, id]);
}

// Moves the row's change time strictly forward (NOW(3) is UTC: the pool pins every connection to UTC) and returns the new token.
// Used when the department matrix changes, because it lives in another table: a dialog opened before the change is then refused as stale.
export async function bumpToken(id, updatedBy, conn) {
  await conn.execute("UPDATE shifts SET updated_at = GREATEST(NOW(3), updated_at + INTERVAL 1000 MICROSECOND), updated_by = ? WHERE id = ?", [updatedBy, id]);
  const [[row]] = await conn.execute(`SELECT ${TOKEN} AS updated_token FROM shifts WHERE id = ?`, [id]);
  return row.updated_token;
}

export async function listDepartmentIds(shiftId, conn = db) {
  const [rows] = await conn.execute(`SELECT department_id FROM department_shifts WHERE shift_id = ? ORDER BY department_id LIMIT ${MATRIX_LIMIT}`, [shiftId]);
  return rows.map((row) => Number(row.department_id));
}

// One statement for the added set; the primary key (department, shift) makes a repeat impossible.
export async function insertDepartments(shiftId, departmentIds, createdBy, conn = db) {
  if (departmentIds.length === 0) return;
  const marks = departmentIds.map(() => "(?, ?, ?)").join(", ");
  await conn.execute(`INSERT INTO department_shifts (department_id, shift_id, created_by) VALUES ${marks}`, departmentIds.flatMap((id) => [id, shiftId, createdBy]));
}

export async function deleteDepartments(shiftId, departmentIds, conn = db) {
  if (departmentIds.length === 0) return;
  const marks = departmentIds.map(() => "?").join(", ");
  await conn.execute(`DELETE FROM department_shifts WHERE shift_id = ? AND department_id IN (${marks})`, [shiftId, ...departmentIds]);
}
