import "server-only";
import { db } from "@/lib/db/mysql";

// DATE columns are read as 'YYYY-MM-DD' text, so no time zone can shift a calendar date.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const LINE_LIMIT = 500; // bounded (rule 16): one term has a handful of heads, each with a few dated lines

const LINE_COLUMNS = `l.id, l.employee_id, l.pay_head_id, h.name AS head_name, t.kind, h.is_code_wage, l.amount,
       ${DAY("l.effective_from")} AS effective_from, ${DAY("l.effective_to")} AS effective_to,
       DATE_FORMAT(l.voided_at, '%Y-%m-%d %H:%i:%s') AS voided_at, l.replaces_line_id`;
const LINE_FROM = "FROM employee_pay_lines l JOIN pay_heads h ON h.id = l.pay_head_id JOIN earn_types t ON t.id = h.earn_type_id";

// The shape the pay-line rules and the screens use. `amount` stays the DECIMAL string.
function toLine(row) {
  return {
    id: Number(row.id),
    employeeId: Number(row.employee_id),
    payHeadId: Number(row.pay_head_id),
    headName: row.head_name,
    kind: row.kind,
    isCodeWage: Boolean(Number(row.is_code_wage)),
    amount: row.amount,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to ?? null,
    voidedAt: row.voided_at ?? null,
    replacesLineId: row.replaces_line_id == null ? null : Number(row.replaces_line_id),
  };
}

// The employee term the lines belong to, with the newest assignment (the open one, else the last): who may see it is decided by the organization and department.
export async function getSubject(employeeId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id, e.campus_id, e.person_id, e.employee_no, p.full_name, e.status, ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end,
            ${DAY("e.left_on")} AS left_on, e.previous_employee_id, e.organization_id, a.department_id
       FROM employees e
       JOIN persons p ON p.id = e.person_id
       LEFT JOIN employment_assignments a ON a.id = (
         SELECT x.id FROM employment_assignments x WHERE x.employee_id = e.id ORDER BY (x.effective_to IS NULL) DESC, x.effective_from DESC, x.id DESC LIMIT 1)
      WHERE e.id = ? LIMIT 1`,
    [employeeId],
  );
  return rows[0] ?? null;
}

// Locks the term row until the caller's transaction ends: every write to the pay lines of this Emp No goes through here first.
export async function lockTerm(employeeId, conn) {
  const [rows] = await conn.execute("SELECT id, status FROM employees WHERE id = ? LIMIT 1 FOR UPDATE", [employeeId]);
  return rows[0] ?? null;
}

// Every line of the term, voided ones included, by head then start day.
export async function listLines(employeeId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.employee_id = ? ORDER BY h.name, l.effective_from, l.id LIMIT ${LINE_LIMIT}`, [employeeId]);
  return rows.map(toLine);
}

export async function getLine(lineId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.id = ? LIMIT 1`, [lineId]);
  return rows[0] ? toLine(rows[0]) : null;
}

// The not-voided lines of one head of one term, newest first (the overlap and void rules read these).
export async function listLinesOfHead(employeeId, payHeadId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.employee_id = ? AND l.pay_head_id = ? AND l.voided_at IS NULL ORDER BY l.effective_from DESC, l.id DESC LIMIT ${LINE_LIMIT}`,
    [employeeId, payHeadId],
  );
  return rows.map(toLine);
}

export async function insertLine(d, conn = db) {
  // `replacesLineId` is given only by a CHANGE (the line it closed the day before); an add and a copy leave it null.
  const [result] = await conn.execute("INSERT INTO employee_pay_lines (employee_id, pay_head_id, amount, effective_from, replaces_line_id, created_by) VALUES (?, ?, ?, ?, ?, ?)", [
    d.employeeId,
    d.payHeadId,
    d.amount,
    d.effectiveFrom,
    d.replacesLineId ?? null,
    d.createdBy,
  ]);
  return Number(result.insertId);
}

// The only change an existing line ever gets besides being voided: its end day (null reopens it).
export async function setEffectiveTo(lineId, day, conn = db) {
  await conn.execute("UPDATE employee_pay_lines SET effective_to = ? WHERE id = ?", [day, lineId]);
}

export async function voidLine(lineId, userId, conn = db) {
  await conn.execute("UPDATE employee_pay_lines SET voided_at = CURRENT_TIMESTAMP(3), voided_by = ? WHERE id = ? AND voided_at IS NULL", [userId, lineId]);
}

// How many not-voided lines each of the given terms has (a term with none is absent from the map).
export async function countLinesByEmployee(employeeIds, conn = db) {
  const ids = [...new Set(employeeIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT employee_id, COUNT(*) AS n FROM employee_pay_lines WHERE voided_at IS NULL AND employee_id IN (${ids.map(() => "?").join(", ")}) GROUP BY employee_id`,
    ids,
  );
  return new Map(rows.map((row) => [Number(row.employee_id), Number(row.n)]));
}
