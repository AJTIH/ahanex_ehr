import "server-only";
import { db } from "@/lib/db/mysql";

// DATE columns are read as 'YYYY-MM-DD' text, so no time zone can shift a calendar date.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

const TERM_COLUMNS = `e.id, e.campus_id, e.person_id, e.employment_id, e.employment_category_id, e.organization_id, e.staff_group_id,
       e.employee_no, e.status, ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end, e.previous_employee_id,
       c.stage, c.term_months AS category_term_months, c.max_total_months`;

export async function insertEmployment(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on, created_by) VALUES (?, ?, ?, ?, ?)", [d.campusId, d.personId, d.empId, d.startedOn, d.createdBy]);
  return result.insertId;
}

export async function getEmployment(id, conn = db) {
  const [rows] = await conn.execute(`SELECT id, campus_id, person_id, emp_id, ${DAY("started_on")} AS started_on, ${DAY("ended_on")} AS ended_on, end_reason FROM employments WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// The person's newest employment with the last term and its stage: the facts the re-engagement rule needs.
export async function findLatestEmployment(personId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT m.id, m.emp_id, ${DAY("m.ended_on")} AS ended_on, m.end_reason, t.id AS last_employee_id, c.stage AS last_stage
       FROM employments m
       JOIN employees t ON t.id = (SELECT x.id FROM employees x WHERE x.employment_id = m.id ORDER BY x.term_start DESC, x.id DESC LIMIT 1)
       JOIN employment_categories c ON c.id = t.employment_category_id
      WHERE m.person_id = ?
      ORDER BY m.started_on DESC, m.id DESC
      LIMIT 1`,
    [personId],
  );
  return rows[0] ?? null;
}

// Serializes everything that opens an employment for one person (a double submit, two HR users): the second waits, then sees the first.
export async function lockPerson(personId, conn = db) {
  await conn.execute("SELECT id FROM persons WHERE id = ? FOR UPDATE", [personId]);
}

export async function reopenEmployment(id, conn = db) {
  await conn.execute("UPDATE employments SET ended_on = NULL, end_reason = NULL WHERE id = ?", [id]);
}

export async function endEmploymentRow(id, endedOn, reason, conn = db) {
  await conn.execute("UPDATE employments SET ended_on = ?, end_reason = ? WHERE id = ?", [endedOn, reason, id]);
}

// One term with its category's stage, locked for the rest of the caller's transaction.
export async function getTermForUpdate(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${TERM_COLUMNS} FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id WHERE e.id = ? LIMIT 1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function getTerm(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${TERM_COLUMNS} FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id WHERE e.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// The term only changes while it is still ACTIVE; a false result means someone else changed it first.
export async function closeTerm(id, { closedReason, termEnd, updatedBy }, conn = db) {
  const [result] = await conn.execute("UPDATE employees SET status = 'CLOSED', closed_reason = ?, term_end = ?, updated_by = ? WHERE id = ? AND status = 'ACTIVE'", [closedReason, termEnd, updatedBy, id]);
  return result.affectedRows === 1;
}

export async function markTermLeft(id, { leftOn, updatedBy }, conn = db) {
  const [result] = await conn.execute("UPDATE employees SET status = 'LEFT', left_on = ?, updated_by = ? WHERE id = ? AND status = 'ACTIVE'", [leftOn, updatedBy, id]);
  return result.affectedRows === 1;
}

export async function insertTerm(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, staff_group_id, employee_no,
                            joined_on, term_start, term_end, previous_employee_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.campusId, d.personId, d.employmentId, d.categoryId, d.organizationId, d.staffGroupId ?? null, d.employeeNo, d.joinedOn, d.termStart, d.termEnd, d.previousEmployeeId ?? null, d.createdBy],
  );
  return result.insertId;
}

// The department / designation / organization a term currently has (the open assignment).
export async function getOpenAssignment(employeeId, conn = db) {
  const [rows] = await conn.execute("SELECT organization_id, department_id, designation_id FROM employment_assignments WHERE employee_id = ? AND effective_to IS NULL ORDER BY effective_from DESC, id DESC LIMIT 1", [employeeId]);
  return rows[0] ?? null;
}

// Every term of one employment, oldest first, with its category and stage.
export async function listTermsOfEmployment(employmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id, e.employee_no, e.status, e.closed_reason, ${DAY("e.term_start")} AS term_start, ${DAY("e.term_end")} AS term_end,
            c.name AS category_name, c.stage, c.term_months
       FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id
      WHERE e.employment_id = ?
      ORDER BY e.term_start, e.id
      LIMIT 200`,
    [employmentId],
  );
  return rows;
}

// Post-retirement months already used by a person (all their post-retirement terms, in any employment).
export async function listPostRetirementTerms(personId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.term_months AS term_months
       FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id
      WHERE e.person_id = ? AND c.stage = 'POST_RETIREMENT' LIMIT 200`,
    [personId],
  );
  return rows.map((row) => ({ termMonths: Number(row.term_months) }));
}

export async function insertProbation(d, conn = db) {
  const [result] = await conn.execute("INSERT INTO employee_probations (employee_id, started_on, base_days, created_by) VALUES (?, ?, ?, ?)", [d.employeeId, d.startedOn, d.baseDays, d.createdBy]);
  return result.insertId;
}

// ACTIVE Trainee / NATS terms whose end date has passed (the only terms the worker closes by itself), oldest first. Bounded.
export async function listExpiredTraineeTerms(campusId, today, conn = db) {
  const [rows] = await conn.execute(
    `SELECT e.id AS employee_id, ${DAY("e.term_end")} AS term_end
       FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id
      WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND c.stage IN ('TRAINEE', 'NATS') AND e.term_end IS NOT NULL AND e.term_end < ?
      ORDER BY e.term_end, e.id
      LIMIT 500`,
    [campusId, today],
  );
  return rows;
}

// ACTIVE Trainee / NATS terms with no end date: the worker cannot close these, so the run only counts them.
export async function countOpenEndedTraineeTerms(campusId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT COUNT(*) AS n FROM employees e JOIN employment_categories c ON c.id = e.employment_category_id WHERE e.campus_id = ? AND e.status = 'ACTIVE' AND c.stage IN ('TRAINEE', 'NATS') AND e.term_end IS NULL",
    [campusId],
  );
  return Number(rows[0].n);
}

// The joining date moved the start of the term: shift the term dates, the first assignment and an unconfirmed probation with it.
export async function updateTermDates(id, { termStart, termEnd, updatedBy }, conn = db) {
  await conn.execute("UPDATE employees SET term_start = ?, term_end = ?, updated_by = ? WHERE id = ?", [termStart, termEnd, updatedBy, id]);
}

// The departments of the term's assignments that start on `day`: the assignment(s) moveAssignmentStart(employeeId, day, ...) would move (same match:
// employee_id and effective_from). Used by the payroll month lock of a moved joining date: the days added or removed belong to this FIRST assignment's
// department, which for a person who moved on is not the current one. -> [departmentId] (normally one).
export async function listAssignmentDepartmentsStartingOn(employeeId, day, conn = db) {
  const [rows] = await conn.execute("SELECT DISTINCT department_id FROM employment_assignments WHERE employee_id = ? AND effective_from = ? LIMIT 10", [employeeId, day]);
  return rows.map((r) => Number(r.department_id));
}

export async function moveAssignmentStart(employeeId, fromDay, toDay, conn = db) {
  await conn.execute("UPDATE employment_assignments SET effective_from = ? WHERE employee_id = ? AND effective_from = ?", [toDay, employeeId, fromDay]);
}

export async function moveProbationStart(employeeId, startedOn, conn = db) {
  await conn.execute("UPDATE employee_probations SET started_on = ? WHERE employee_id = ? AND confirmed_on IS NULL", [startedOn, employeeId]);
}
