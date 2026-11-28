import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules, no rights. DATE columns come back as 'YYYY-MM-DD' text, TIME columns as 'HH:MM', ids as numbers. Employees are identified by Emp No
// (employees.employee_no) only: the internal employments.emp_id is never selected. The tables are attendance_regularizations and one_hour_permissions (migration 0083).
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const HHMM = (column) => `TIME_FORMAT(${column}, '%H:%i')`;
const IDS_MAX = 5000;
const ROWS_MAX = 20000;
const cleanIds = (ids) => [...new Set((ids ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, IDS_MAX);
const marks = (n) => Array.from({ length: n }, () => "?").join(", ");

// ---- reads for the attendance sheets (one query per kind for a whole page of people)

// The LIVE (waiting or approved) missed-punch requests whose shift date is in [from, to]:
// -> [{ employmentId, date, status, missing, claimedIn, claimedOut }], by employment then date.
export async function listRegularizationDays(employmentIds, from, to, conn = db) {
  const ids = cleanIds(employmentIds);
  if (ids.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT employment_id, ${DAY("shift_date")} AS shift_date, status, missing, ${HHMM("claimed_in")} AS claimed_in, ${HHMM("claimed_out")} AS claimed_out
       FROM attendance_regularizations
      WHERE employment_id IN (${marks(ids.length)}) AND status IN ('PENDING', 'APPROVED') AND shift_date BETWEEN ? AND ?
      ORDER BY employment_id, shift_date LIMIT ${ROWS_MAX}`,
    [...ids, from, to],
  );
  return rows.map((r) => ({ employmentId: Number(r.employment_id), date: r.shift_date, status: r.status, missing: r.missing, claimedIn: r.claimed_in ?? null, claimedOut: r.claimed_out ?? null }));
}

// The LIVE one-hour permissions whose date is in [from, to]: -> [{ employmentId, date, status, permittedFrom, permittedTo }], by employment then date.
export async function listPermissionDays(employmentIds, from, to, conn = db) {
  const ids = cleanIds(employmentIds);
  if (ids.length === 0) return [];
  const [rows] = await conn.execute(
    `SELECT employment_id, ${DAY("permission_date")} AS permission_date, status, ${HHMM("permitted_from")} AS permitted_from, ${HHMM("permitted_to")} AS permitted_to
       FROM one_hour_permissions
      WHERE employment_id IN (${marks(ids.length)}) AND status IN ('PENDING', 'APPROVED') AND permission_date BETWEEN ? AND ?
      ORDER BY employment_id, permission_date LIMIT ${ROWS_MAX}`,
    [...ids, from, to],
  );
  return rows.map((r) => ({ employmentId: Number(r.employment_id), date: r.permission_date, status: r.status, permittedFrom: r.permitted_from, permittedTo: r.permitted_to }));
}
