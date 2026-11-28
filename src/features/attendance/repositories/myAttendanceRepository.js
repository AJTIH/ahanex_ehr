import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only; no rules, no rights. The employee's own data for the My attendance screen. Employees are identified by Emp No (employees.employee_no) only:
// the internal employments.emp_id is never selected.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const PUNCH_LIMIT = 5000;

// The employment with the latest term's Emp No, the person's name, the campus of the person and the organization of that term.
export async function getEmploymentHeader(employmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT m.id, p.campus_id, e.employee_no, p.full_name, e.organization_id, ${DAY("m.started_on")} AS started_on, ${DAY("m.ended_on")} AS ended_on
       FROM employments m
       JOIN persons p ON p.id = m.person_id
       JOIN employees e ON e.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
      WHERE m.id = ? LIMIT 1`,
    [employmentId],
  );
  const r = rows[0];
  return r ? { employmentId: Number(r.id), campusId: Number(r.campus_id), empNo: String(r.employee_no), fullName: r.full_name, organizationId: Number(r.organization_id), startedOn: r.started_on, endedOn: r.ended_on ?? null } : null;
}

// The employment's punches between two UTC instants ('YYYY-MM-DD HH:MM:SS.mmm'): MATCHED only (never a bad clock or an unmatched code), from devices that
// count for attendance (a punch whose device is not known yet counts), oldest first.
export async function listPunches(employmentId, fromUtc, toUtc, conn = db) {
  const [rows] = await conn.execute(
    `SELECT p.punched_at, t.alias, t.area, p.verify_type
       FROM attendance_punches p
       LEFT JOIN attendance_terminals t ON t.campus_id = p.campus_id AND t.terminal_sn = p.terminal_sn
      WHERE p.employment_id = ? AND p.match_status = 'MATCHED' AND p.punched_at BETWEEN ? AND ?
        AND (t.id IS NULL OR t.counts_for_attendance = 1)
      ORDER BY p.punched_at LIMIT ${PUNCH_LIMIT}`,
    [employmentId, fromUtc, toUtc],
  );
  return rows.map((r) => ({ punchedAtMs: new Date(r.punched_at).getTime(), deviceAlias: r.alias ?? null, deviceArea: r.area ?? null, verifyType: r.verify_type === null ? null : Number(r.verify_type) }));
}

// The same read for many employments at once (a page of a team list): rows carry the employmentId, ordered by employment then time.
// `receivedByUtc` ('YYYY-MM-DD HH:MM:SS', optional): only punches received (received_at) at or before it — the payroll run reads the punches as they were
// when the month was locked. Left out, every punch is read (every other caller).
export async function listPunchesForMany(employmentIds, fromUtc, toUtc, conn = db, receivedByUtc = null) {
  if (employmentIds.length === 0) return [];
  const marks = employmentIds.map(() => "?").join(", ");
  const received = receivedByUtc ? " AND p.received_at <= ?" : "";
  const [rows] = await conn.execute(
    `SELECT p.employment_id, p.punched_at, t.alias, t.area, p.verify_type
       FROM attendance_punches p
       LEFT JOIN attendance_terminals t ON t.campus_id = p.campus_id AND t.terminal_sn = p.terminal_sn
      WHERE p.employment_id IN (${marks}) AND p.match_status = 'MATCHED' AND p.punched_at BETWEEN ? AND ?${received}
        AND (t.id IS NULL OR t.counts_for_attendance = 1)
      ORDER BY p.employment_id, p.punched_at LIMIT 20000`,
    receivedByUtc ? [...employmentIds, fromUtc, toUtc, receivedByUtc] : [...employmentIds, fromUtc, toUtc],
  );
  return rows.map((r) => ({ employmentId: Number(r.employment_id), punchedAtMs: new Date(r.punched_at).getTime(), deviceAlias: r.alias ?? null, deviceArea: r.area ?? null, verifyType: r.verify_type === null ? null : Number(r.verify_type) }));
}
