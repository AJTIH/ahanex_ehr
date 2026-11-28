// Inserts an employee TERM the way the schema of migration 0044 needs it: an `employments` row (the Emp ID) and an
// `employees` row (the Emp No) in the campus's Permanent category. Used by tests that need an employee but not the
// numbering flow. Plain ESM, no server-only: integration tests and Playwright specs both import it.
//
// `conn` is any mysql2 connection or pool (`.execute`). Integration tests may leave it out: the app pool is used then.

let counter = 0;

// Numbers far above anything the EMP_ID / EMPLOYEE sequences issue, unique within a run (and across runs, by chance).
export const nextEmployeeNo = () => 7_000_000_000 + Math.floor(Math.random() * 1_000_000) * 100 + ++counter;

async function connection(conn) {
  if (conn) return conn;
  return (await import("@/lib/db/mysql")).db;
}

// -> the id of the new `employees` row. `employeeNo` is a number; the Emp ID defaults to a number derived from it.
// `status` / `leftOn` let a test create a term that has already ended (an employment that ended the same day).
export async function createTestEmployee({ campusId, personId, organizationId, employeeNo = nextEmployeeNo(), empId, joinedOn = null, termStart, status = "ACTIVE", leftOn = null, createdBy = null }, conn) {
  const c = await connection(conn);
  const [[category]] = await c.execute("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [campusId]);
  if (!category) throw new Error("The test database has no Permanent employment category for this campus.");
  const start = termStart ?? joinedOn ?? "2026-01-05";
  const ended = status === "LEFT";
  const [employment] = await c.execute(
    "INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [campusId, personId, empId ?? Number(employeeNo) + 10_000_000_000, start, ended ? leftOn : null, ended ? "OTHER" : null, createdBy],
  );
  const [term] = await c.execute(
    `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, joined_on, term_start, status, left_on, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [campusId, personId, employment.insertId, category.id, organizationId, employeeNo, joinedOn, start, status, ended ? leftOn : null, createdBy],
  );
  return Number(term.insertId);
}
