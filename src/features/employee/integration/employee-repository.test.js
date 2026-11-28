import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee, nextEmployeeNo } from "../../../../test-support/employees.js";

afterAll(closePool);

const ALL = { sql: "1 = 1", params: [] };
// The same column map the service gives scopeSql().
const COLUMNS = { organization: "e.organization_id", department: "a.department_id" };
const scope = (patch) => ({ all: false, organizationIds: [], departmentIds: [], self: false, ...patch });
const NO_FILTER = { q: "", organizationId: null, departmentId: null, status: null, stage: null };
const empIdOf = (no) => no + 10_000_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Marks that make this file's rows findable by the list's own search, so rows of other files never interfere.
const MARK = unique("EMPIT"); // the four employees of the list tests
const PAGED = unique("EMPPG"); // 51 employees: one more than a page
const SOLO = unique("EMPONE"); // employees a single test owns
// Employee numbers are numbers (BIGINT), all of the same length, so one number is never part of another.
const nextNo = nextEmployeeNo;

let CAMPUS;
let ORG; // the hospital
let ORG2; // the dental college
let deptA;
let deptB;
let deptC; // of ORG2
let desigA;
let desigB;
let desigC; // of ORG2
const people = {}; // asha, binu, chitra, deepa -> { id, personId, no }

async function insertMaster(table, organizationId, name) {
  const [result] = await db.execute(`INSERT INTO ${table} (organization_id, code, name) VALUES (?, ?, ?)`, [organizationId, unique("EI").slice(0, 28), name]);
  return Number(result.insertId);
}

// One employee the way the service writes it: person, employment + term (test-support/employees.js), first assignment.
async function add({ name, no = nextNo(), organizationId = ORG, departmentId = deptA, designationId = desigA, joinedOn = null, from = "2026-01-05", mobileNo = null, email = null }) {
  const personId = Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: name, mobileNo, email, createdBy: null }));
  const id = await createTestEmployee({ campusId: CAMPUS, personId, organizationId, employeeNo: no, joinedOn });
  const assignmentId = Number(await employeeRepository.insertAssignment({ employeeId: id, departmentId, designationId, effectiveFrom: from, createdBy: null }));
  return { id, personId, no, assignmentId };
}

async function markLeft(employee, leftOn) {
  // Leaving is employmentService.endEmployment's job; here the row is set directly (the repository no longer touches the status).
  await db.execute("UPDATE employees SET status = 'LEFT', left_on = ? WHERE id = ?", [leftOn, employee.id]);
  await employeeRepository.closeOpenAssignment(employee.id, leftOn);
}

const BY_NAME = { key: "name", dir: "asc" }; // the default order is the last entry first; these tests read names in order
const names = (rows, mark = MARK) => rows.map((r) => r.full_name.replace(`${mark} `, ""));
const list = (filters = {}, where = ALL, page = 1, campus = CAMPUS) => employeeRepository.listEmployees(campus, where, { ...NO_FILTER, q: MARK, ...filters }, page, undefined, BY_NAME);
const count = (filters = {}, where = ALL, campus = CAMPUS) => employeeRepository.countEmployees(campus, where, { ...NO_FILTER, q: MARK, ...filters });

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE code = 'TMH'")).id);
  ORG2 = Number((await one("SELECT id FROM organizations WHERE code = 'TDC'")).id);
  deptA = await insertMaster("departments", ORG, `${MARK} Dept A`);
  deptB = await insertMaster("departments", ORG, `${MARK} Dept B`);
  deptC = await insertMaster("departments", ORG2, `${MARK} Dept C`);
  desigA = await insertMaster("designations", ORG, `${MARK} Desig A`);
  desigB = await insertMaster("designations", ORG, `${MARK} Desig B`);
  desigC = await insertMaster("designations", ORG2, `${MARK} Desig C`);

  people.asha = await add({ name: `${MARK} Asha`, joinedOn: "2026-01-05" });
  people.binu = await add({ name: `${MARK} Binu`, departmentId: deptB, designationId: desigB });
  people.chitra = await add({ name: `${MARK} Chitra`, organizationId: ORG2, departmentId: deptC, designationId: desigC });
  people.deepa = await add({ name: `${MARK} Deepa` });
  await markLeft(people.deepa, "2026-06-30");

  // One more than a page (PAGE_SIZE is 50), named so that the order by name is known.
  for (let n = 1; n <= 51; n++) await add({ name: `${PAGED} ${String(n).padStart(2, "0")}` });
});

// The repository's SQL against the real schema of migrations 0031 and 0044.
describe("employeeRepository on MySQL", () => {
  describe("person, employee and assignment", () => {
    it("round-trips a person, the employment and the first assignment", async () => {
      const no = nextNo();
      const made = await add({ name: `${SOLO} Round Trip`, no, joinedOn: "2026-01-05", from: "2026-01-05", mobileNo: "9876543210", email: "round.trip@example.in" });
      const row = await employeeRepository.getEmployee(made.id);
      expect(row).toMatchObject({
        employee_no: no,
        emp_id: empIdOf(no),
        stage: "PERMANENT",
        term_start: "2026-01-05",
        term_end: null,
        staff_group_name: null,
        full_name: `${SOLO} Round Trip`,
        mobile_no: "9876543210",
        email: "round.trip@example.in",
        organization_name: "Travancore Medicity Hospital",
        joined_on: "2026-01-05",
        status: "ACTIVE", // the column default
        left_on: null,
        department_name: `${MARK} Dept A`,
        designation_name: `${MARK} Desig A`,
        effective_from: "2026-01-05",
      });
      expect(Number(row.id)).toBe(made.id);
      expect(Number(row.campus_id)).toBe(CAMPUS);
      expect(Number(row.person_id)).toBe(made.personId);
      expect(Number(row.organization_id)).toBe(ORG);
      expect(Number(row.department_id)).toBe(deptA);
      expect(Number(row.designation_id)).toBe(desigA);
      expect(Number(row.assignment_id)).toBe(made.assignmentId);
    });

    it("optional contact details and the joining date are stored as NULL", async () => {
      const made = await add({ name: `${SOLO} No Contact` });
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({ mobile_no: null, email: null, joined_on: null });
    });

    it("updates the person and the employee, and records who did it", async () => {
      const made = await add({ name: `${SOLO} Before`, mobileNo: "9876543210", email: "before@example.in", joinedOn: "2026-01-05" });
      await employeeRepository.updatePerson(made.personId, { fullName: `${SOLO} After`, mobileNo: null, email: null, updatedBy: 1 });
      await employeeRepository.updateEmployee(made.id, { joinedOn: "2026-02-01", organizationId: ORG, staffGroupId: null, updatedBy: 1 });
      // The number, the status and the leaving date are not this function's to change.
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({
        full_name: `${SOLO} After`, mobile_no: null, email: null, employee_no: made.no, joined_on: "2026-02-01", status: "ACTIVE", left_on: null,
      });
      expect(Number((await one("SELECT updated_by FROM employees WHERE id = ?", [made.id])).updated_by)).toBe(1);
      expect(Number((await one("SELECT updated_by FROM persons WHERE id = ?", [made.personId])).updated_by)).toBe(1);
    });

    it("getPersonForUpdate returns the person's contact columns (current read, row locked inside a transaction) and null for a missing person", async () => {
      const made = await add({ name: `${SOLO} Lock`, mobileNo: "9876543210", email: "lock@example.in" });
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        expect(await employeeRepository.getPersonForUpdate(made.personId, conn)).toEqual({ id: made.personId, mobile_no: "9876543210", email: "lock@example.in" });
        expect(await employeeRepository.getPersonForUpdate(2_000_000_000, conn)).toBeNull();
        await conn.rollback();
      } finally {
        conn.release();
      }
    });

    it("the organization of the term can change (a transfer), and its numbers stay", async () => {
      const made = await add({ name: `${SOLO} Transfer` });
      await employeeRepository.updateEmployee(made.id, { joinedOn: null, organizationId: ORG2, staffGroupId: null, updatedBy: null });
      const row = await employeeRepository.getEmployee(made.id);
      expect(Number(row.organization_id)).toBe(ORG2);
      expect(row).toMatchObject({ employee_no: made.no, emp_id: empIdOf(made.no) });
      // The new assignment records the organization it was made in.
      const assignmentId = Number(await employeeRepository.insertAssignment({ employeeId: made.id, organizationId: ORG2, departmentId: deptC, designationId: desigC, effectiveFrom: "2026-03-01", createdBy: null }));
      expect(Number((await one("SELECT organization_id FROM employment_assignments WHERE id = ?", [assignmentId])).organization_id)).toBe(ORG2);
    });

    it("a missing employee is null", async () => {
      expect(await employeeRepository.getEmployee(999_999_999)).toBeNull();
    });

    it("an employee with no assignment at all is still returned, with an empty placement", async () => {
      const personId = await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${SOLO} Unplaced`, createdBy: null });
      const id = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
      expect(await employeeRepository.getEmployee(id)).toMatchObject({ full_name: `${SOLO} Unplaced`, assignment_id: null, department_id: null, department_name: null, designation_name: null, effective_from: null });
      expect(await employeeRepository.listAssignments(id)).toEqual([]);
    });

    it("an employee needs an existing person, organization, department and designation (foreign keys)", async () => {
      await expect(createTestEmployee({ campusId: CAMPUS, personId: 999_999_999, organizationId: ORG })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      const personId = await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${SOLO} FK`, createdBy: null });
      await expect(createTestEmployee({ campusId: CAMPUS, personId, organizationId: 999_999_999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(
        employeeRepository.insertAssignment({ employeeId: people.asha.id, departmentId: 999_999_999, designationId: desigA, effectiveFrom: "2026-09-01", createdBy: null }),
      ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(
        employeeRepository.insertAssignment({ employeeId: people.asha.id, departmentId: deptA, designationId: 999_999_999, effectiveFrom: "2026-09-01", createdBy: null }),
      ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    });
  });

  describe("employee number", () => {
    it("is a number, and unique within the campus: a second insert with the same number is ER_DUP_ENTRY", async () => {
      expect(typeof people.asha.no).toBe("number");
      expect(Number((await employeeRepository.getEmployee(people.asha.id)).employee_no)).toBe(people.asha.no);
      const personId = Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${SOLO} Duplicate`, createdBy: null }));
      await expect(createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, employeeNo: people.asha.no })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      // ... also when the other employee works for another organization of the same campus
      await expect(createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG2, employeeNo: people.asha.no })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    });

    it("findByNumber finds the employee of this campus only", async () => {
      expect(Number((await employeeRepository.findByNumber(CAMPUS, people.asha.no)).id)).toBe(people.asha.id);
      expect(await employeeRepository.findByNumber(CAMPUS, 5_999_999_999)).toBeNull();
      expect(await employeeRepository.findByNumber(CAMPUS + 999_999, people.asha.no)).toBeNull();
    });
  });

  // Status and dates are written by employmentService (endEmployment, issueNextTerm); here the CHECK itself is tested with SQL.
  describe("status, leaving date and closing reason (CHECK chk_employees_status_dates)", () => {
    const set = (id, assignments, params = []) => db.execute(`UPDATE employees SET ${assignments} WHERE id = ?`, [...params, id]);

    it("LEFT without a leaving date is refused by the database", async () => {
      const made = await add({ name: `${SOLO} Check One` });
      await expect(set(made.id, "status = 'LEFT', left_on = NULL")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED", message: expect.stringContaining("chk_employees_status_dates") });
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({ status: "ACTIVE", left_on: null });
    });

    it("ACTIVE with a leaving date is refused by the database", async () => {
      const made = await add({ name: `${SOLO} Check Two` });
      await expect(set(made.id, "left_on = ?", ["2026-06-30"])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({ status: "ACTIVE", left_on: null });
    });

    it("LEFT with a leaving date is stored", async () => {
      const made = await add({ name: `${SOLO} Check Three` });
      await set(made.id, "status = 'LEFT', left_on = ?", ["2026-06-30"]);
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({ status: "LEFT", left_on: "2026-06-30" });
    });

    it("CLOSED needs a closing reason, and a reason belongs to a CLOSED term only", async () => {
      const made = await add({ name: `${SOLO} Check Four` });
      await expect(set(made.id, "status = 'CLOSED'")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      await expect(set(made.id, "closed_reason = 'RENEWED'")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      await set(made.id, "status = 'CLOSED', closed_reason = 'RENEWED'");
      expect(await employeeRepository.getEmployee(made.id)).toMatchObject({ status: "CLOSED", closed_reason: "RENEWED" });
    });
  });

  describe("listEmployees / countEmployees", () => {
    it("lists the last entry first by default, and sorts by a whitelisted column on request", async () => {
      const filters = { ...NO_FILTER, q: MARK };
      const ids = (rows) => rows.map((r) => Number(r.id));
      const byDefault = ids(await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1));
      expect(byDefault).toEqual([...byDefault].sort((a, b) => b - a));
      expect(names(await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, 50, { key: "name", dir: "desc" }))).toEqual(["Deepa", "Chitra", "Binu", "Asha"]);
      expect(ids(await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, 50, { key: "id; DROP TABLE employees", dir: "asc" }))).toEqual(byDefault);
    });

    it("lists by name with the organization, the current department and designation", async () => {
      const rows = await list();
      expect(names(rows)).toEqual(["Asha", "Binu", "Chitra", "Deepa"]);
      expect(rows[0]).toMatchObject({ employee_no: people.asha.no, emp_id: empIdOf(people.asha.no), stage: "PERMANENT", organization_name: "Travancore Medicity Hospital", department_name: `${MARK} Dept A`, designation_name: `${MARK} Desig A`, status: "ACTIVE" });
      expect(rows[2]).toMatchObject({ organization_name: "Travancore Dental College", department_name: `${MARK} Dept C` });
      expect(await count()).toBe(4);
    });

    it("someone who has left is listed with the last department they held", async () => {
      const [deepa] = await list({ status: "LEFT" });
      expect(deepa).toMatchObject({ status: "LEFT", left_on: "2026-06-30", department_name: `${MARK} Dept A`, designation_name: `${MARK} Desig A` });
    });

    it("filters by status, and the count matches", async () => {
      expect(names(await list({ status: "ACTIVE" }))).toEqual(["Asha", "Binu", "Chitra"]);
      expect(await count({ status: "ACTIVE" })).toBe(3);
      expect(names(await list({ status: "LEFT" }))).toEqual(["Deepa"]);
      expect(await count({ status: "LEFT" })).toBe(1);
    });

    it("filters by organization, and the count matches", async () => {
      expect(names(await list({ organizationId: ORG2 }))).toEqual(["Chitra"]);
      expect(await count({ organizationId: ORG2 })).toBe(1);
      expect(names(await list({ organizationId: ORG }))).toEqual(["Asha", "Binu", "Deepa"]);
      expect(await count({ organizationId: ORG })).toBe(3);
    });

    it("filters by department, and the count matches", async () => {
      expect(names(await list({ departmentId: deptB }))).toEqual(["Binu"]);
      expect(await count({ departmentId: deptB })).toBe(1);
      expect(names(await list({ departmentId: deptA, status: "ACTIVE" }))).toEqual(["Asha"]);
      expect(await count({ departmentId: deptA, status: "ACTIVE" })).toBe(1);
    });

    it("searches the Emp No and the name, ignoring case", async () => {
      expect(names(await list({ q: String(people.binu.no) }))).toEqual(["Binu"]);
      expect(await count({ q: String(people.binu.no) })).toBe(1);
      expect(names(await list({ q: `${MARK} chit`.toLowerCase() }))).toEqual(["Chitra"]);
    });

    it("filters by stage, and the count matches", async () => {
      expect(names(await list({ stage: "PERMANENT" }))).toEqual(["Asha", "Binu", "Chitra", "Deepa"]);
      expect(await count({ stage: "PERMANENT" })).toBe(4);
      expect(await list({ stage: "CONTRACT" })).toEqual([]);
      expect(await count({ stage: "CONTRACT" })).toBe(0);
    });

    it("LIKE wildcards typed by a person are literal", async () => {
      expect(await list({ q: `${MARK}%` })).toEqual([]);
      expect(await list({ q: MARK.replace("E", "_") })).toEqual([]); // "_" is not "any character"
      expect(await count({ q: MARK.replace("E", "_") })).toBe(0);
      expect(names(await list({ q: MARK }))).toHaveLength(4); // the mark itself contains "_" and still matches
    });

    it("an injection attempt is only data", async () => {
      expect(await list({ q: "x' OR '1'='1" })).toEqual([]);
      expect(await list({ q: "'; DROP TABLE employees; --" })).toEqual([]);
      expect(await count()).toBe(4); // the table is intact
    });

    it("an empty scope sees nothing", async () => {
      const nothing = scopeSql(scope({}), COLUMNS);
      expect(nothing.sql).toBe("1 = 0");
      expect(await list({}, nothing)).toEqual([]);
      expect(await count({}, nothing)).toBe(0);
    });

    it("an organization scope limits the list in SQL", async () => {
      const where = scopeSql(scope({ organizationIds: [ORG2] }), COLUMNS);
      expect(names(await list({}, where))).toEqual(["Chitra"]);
      expect(await count({}, where)).toBe(1);
    });

    it("a department scope limits the list to the employees currently placed there", async () => {
      const where = scopeSql(scope({ departmentIds: [deptB] }), COLUMNS);
      expect(names(await list({}, where))).toEqual(["Binu"]);
      expect(await count({}, where)).toBe(1);
    });

    it("an organization scope and a department scope add up (OR), and filters narrow inside the scope (AND)", async () => {
      const where = scopeSql(scope({ organizationIds: [ORG2], departmentIds: [deptB] }), COLUMNS);
      expect(names(await list({}, where))).toEqual(["Binu", "Chitra"]);
      expect(await count({}, where)).toBe(2);
      expect(names(await list({ organizationId: ORG }, where))).toEqual(["Binu"]);
      // A filter can never reach outside the scope.
      expect(await list({ departmentId: deptA }, where)).toEqual([]);
      expect(await count({ departmentId: deptA }, where)).toBe(0);
    });

    it("another campus sees none of these employees", async () => {
      expect(await list({}, ALL, 1, CAMPUS + 999_999)).toEqual([]);
      expect(await count({}, ALL, CAMPUS + 999_999)).toBe(0);
    });

    it("pages 50 at a time in a stable order, and the count is the whole result", async () => {
      const filters = { ...NO_FILTER, q: PAGED };
      const first = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, undefined, BY_NAME);
      const second = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 2, undefined, BY_NAME);
      const third = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 3, undefined, BY_NAME);
      expect(first).toHaveLength(50);
      expect(second).toHaveLength(1);
      expect(third).toEqual([]);
      expect(names(first, PAGED)[0]).toBe("01");
      expect(names(first, PAGED)[49]).toBe("50");
      expect(names(second, PAGED)).toEqual(["51"]);
      expect(new Set([...first, ...second].map((r) => Number(r.id))).size).toBe(51);
      expect(await employeeRepository.countEmployees(CAMPUS, ALL, filters)).toBe(51);
    });

    it("pages by the size the screen asks for (rows that fit), with the right offset on later pages", async () => {
      const filters = { ...NO_FILTER, q: PAGED };
      const first = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, 14, BY_NAME);
      const second = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 2, 14, BY_NAME);
      const last = await employeeRepository.listEmployees(CAMPUS, ALL, filters, 4, 14, BY_NAME);
      expect(first).toHaveLength(14);
      expect(second).toHaveLength(14);
      expect(names(second, PAGED)[0]).toBe("15");
      expect(last).toHaveLength(9); // 51 = 3 x 14 + 9
      expect(names(last, PAGED)[0]).toBe("43");
    });

    it("a page size that is not a number falls back to 50, and text after a number never reaches the SQL", async () => {
      const filters = { ...NO_FILTER, q: PAGED };
      expect(await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, "abc")).toHaveLength(50);
      // Only the leading whole number is read (here 1): the rest is dropped, so nothing can be injected.
      expect(await employeeRepository.listEmployees(CAMPUS, ALL, filters, 1, "1; DROP TABLE employees")).toHaveLength(1);
    });

    it("carries the id of the person's current photo (null without one), for the avatar in the list", async () => {
      const made = await add({ name: `${SOLO} Photo` });
      const find = async () => (await employeeRepository.listEmployees(CAMPUS, ALL, { ...NO_FILTER, q: `${SOLO} Photo` }, 1))[0];
      expect((await find()).photo_document_id).toBeNull();

      const uploader = Number((await one("SELECT id FROM users ORDER BY id LIMIT 1")).id);
      const newPhotoFile = async (n) => {
        const key = `${Date.now().toString(36)}${process.pid}${n}`.padEnd(44, "1").slice(0, 44);
        const [r] = await db.execute(
          `INSERT INTO stored_files (campus_id, purpose, storage_key, original_name, mime_type, size_bytes, sha256, enc_key_wrapped, enc_nonce, scan_status, scanner, sensitivity, uploaded_by)
           VALUES (?, 'PROFILE_PHOTO', ?, 'p.png', 'image/png', 10, ?, 'k', 'n', 'CLEAN', 'mock', 'NORMAL', ?)`,
          [CAMPUS, key, "c".repeat(64), uploader],
        );
        return Number(r.insertId);
      };
      const insertPhoto = async (n) => {
        const [r] = await db.execute("INSERT INTO person_documents (person_id, kind, file_id, is_photo, is_active, created_by) VALUES (?, 'OTHER', ?, 1, 1, ?)", [made.personId, await newPhotoFile(n), uploader]);
        return Number(r.insertId);
      };
      const first = await insertPhoto(1);
      expect(Number((await find()).photo_document_id)).toBe(first);

      // A replaced photo is kept but inactive: the list shows the current one only.
      await db.execute("UPDATE person_documents SET is_active = 0 WHERE id = ?", [first]);
      const second = await insertPhoto(2);
      expect(Number((await find()).photo_document_id)).toBe(second);
      expect(await employeeRepository.countEmployees(CAMPUS, ALL, { ...NO_FILTER, q: `${SOLO} Photo` })).toBe(1); // the subquery never multiplies rows
    });

    it("a page number that is not a number is the first page", async () => {
      const rows = await employeeRepository.listEmployees(CAMPUS, ALL, { ...NO_FILTER, q: PAGED }, "abc; DROP TABLE employees");
      expect(rows).toHaveLength(50);
    });
  });

  describe("assignments (effective-dated history)", () => {
    it("closeOpenAssignment ends only the open row, and listAssignments gives the history newest first", async () => {
      const made = await add({ name: `${SOLO} Mover`, from: "2026-01-05" });
      await employeeRepository.closeOpenAssignment(made.id, "2026-02-28");
      await employeeRepository.insertAssignment({ employeeId: made.id, departmentId: deptB, designationId: desigA, effectiveFrom: "2026-03-01", createdBy: null });
      await employeeRepository.closeOpenAssignment(made.id, "2026-06-30"); // must not touch the row closed in February
      await employeeRepository.insertAssignment({ employeeId: made.id, departmentId: deptB, designationId: desigB, effectiveFrom: "2026-07-01", createdBy: null });

      const history = await employeeRepository.listAssignments(made.id);
      expect(history.map((a) => [a.department_name, a.designation_name, a.effective_from, a.effective_to])).toEqual([
        [`${MARK} Dept B`, `${MARK} Desig B`, "2026-07-01", null],
        [`${MARK} Dept B`, `${MARK} Desig A`, "2026-03-01", "2026-06-30"],
        [`${MARK} Dept A`, `${MARK} Desig A`, "2026-01-05", "2026-02-28"],
      ]);
      expect(Number(history[2].id)).toBe(made.assignmentId); // the first row was kept, only closed
    });

    it("the employee row carries the newest assignment: the open one", async () => {
      const made = await add({ name: `${SOLO} Current`, from: "2026-01-05" });
      await employeeRepository.closeOpenAssignment(made.id, "2026-02-28");
      const newest = await employeeRepository.insertAssignment({ employeeId: made.id, departmentId: deptB, designationId: desigB, effectiveFrom: "2026-03-01", createdBy: null });
      const row = await employeeRepository.getEmployee(made.id);
      expect(row).toMatchObject({ department_name: `${MARK} Dept B`, designation_name: `${MARK} Desig B`, effective_from: "2026-03-01" });
      expect(Number(row.assignment_id)).toBe(Number(newest));
      // The list's department filter follows the current placement, not the history.
      const solo = { ...NO_FILTER, q: `${SOLO} Current` };
      expect(await employeeRepository.countEmployees(CAMPUS, ALL, { ...solo, departmentId: deptB })).toBe(1);
      expect(await employeeRepository.countEmployees(CAMPUS, ALL, { ...solo, departmentId: deptA })).toBe(0);
    });

    it("closing one employee's assignment leaves everybody else's open", async () => {
      const leaver = await add({ name: `${SOLO} Leaver` });
      const stayer = await add({ name: `${SOLO} Stayer` });
      await employeeRepository.closeOpenAssignment(leaver.id, "2026-06-30");
      expect((await employeeRepository.listAssignments(leaver.id))[0].effective_to).toBe("2026-06-30");
      expect((await employeeRepository.listAssignments(stayer.id))[0].effective_to).toBeNull();
    });

    it("closing when nothing is open changes nothing (someone who had already left)", async () => {
      const before = await employeeRepository.listAssignments(people.deepa.id);
      await employeeRepository.closeOpenAssignment(people.deepa.id, "2026-12-31");
      expect(await employeeRepository.listAssignments(people.deepa.id)).toEqual(before);
      expect(before[0].effective_to).toBe("2026-06-30");
    });

    it("an assignment cannot end before it starts (CHECK chk_employment_assignments_dates)", async () => {
      const made = await add({ name: `${SOLO} Backwards`, from: "2026-03-01" });
      await expect(employeeRepository.closeOpenAssignment(made.id, "2026-02-28")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      expect((await employeeRepository.listAssignments(made.id))[0].effective_to).toBeNull();
      // Ending on the day it started is allowed (joined and left the same day).
      await employeeRepository.closeOpenAssignment(made.id, "2026-03-01");
      expect((await employeeRepository.listAssignments(made.id))[0].effective_to).toBe("2026-03-01");
    });
  });

  describe("dates", () => {
    it("come back as 'YYYY-MM-DD' text, never as a Date a time zone could shift", async () => {
      const made = await add({ name: `${SOLO} Dates`, joinedOn: "2026-01-01", from: "2026-01-01" });
      await markLeft(made, "2026-12-31");
      await employeeRepository.updateEmployee(made.id, { joinedOn: "2026-01-01", organizationId: ORG, staffGroupId: null, updatedBy: null });

      const row = await employeeRepository.getEmployee(made.id);
      expect(row).toMatchObject({ joined_on: "2026-01-01", left_on: "2026-12-31", effective_from: "2026-01-01", term_start: "2026-01-01" });
      for (const key of ["joined_on", "left_on", "effective_from", "term_start"]) {
        expect(typeof row[key], key).toBe("string");
        expect(row[key]).toMatch(DAY);
      }
      const [listed] = await employeeRepository.listEmployees(CAMPUS, ALL, { ...NO_FILTER, q: `${SOLO} Dates` }, 1);
      expect(listed).toMatchObject({ joined_on: "2026-01-01", left_on: "2026-12-31", effective_from: "2026-01-01" });
      const [assignment] = await employeeRepository.listAssignments(made.id);
      expect(assignment).toMatchObject({ effective_from: "2026-01-01", effective_to: "2026-12-31" });
      expect(typeof assignment.effective_to).toBe("string");
    });

    it("the columns really are DATE (not DATETIME)", async () => {
      const [rows] = await db.query(
        `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('employees', 'employment_assignments')
            AND COLUMN_NAME IN ('joined_on', 'left_on', 'effective_from', 'effective_to') ORDER BY TABLE_NAME, COLUMN_NAME`,
      );
      expect(rows.map((r) => `${r.t}.${r.c}:${r.type}`)).toEqual([
        "employees.joined_on:date",
        "employees.left_on:date",
        "employment_assignments.effective_from:date",
        "employment_assignments.effective_to:date",
      ]);
    });
  });

  describe("searchActive (the picker other modules use)", () => {
    it("finds active employees by name or number, with their current department, and never one who has left", async () => {
      const rows = await employeeRepository.searchActive(CAMPUS, MARK);
      expect(names(rows)).toEqual(["Asha", "Binu", "Chitra"]); // by name; Deepa has left
      expect(rows[1]).toMatchObject({ employee_no: people.binu.no, department_name: `${MARK} Dept B` });
      expect(Number(rows[1].id)).toBe(people.binu.id);

      expect(names(await employeeRepository.searchActive(CAMPUS, String(people.asha.no)))).toEqual(["Asha"]);
      expect(await employeeRepository.searchActive(CAMPUS, String(people.deepa.no))).toEqual([]);
      expect(await employeeRepository.searchActive(CAMPUS, `${MARK} Deepa`)).toEqual([]);
    });

    it("is limited to the campus, treats wildcards as text and returns at most 20", async () => {
      expect(await employeeRepository.searchActive(CAMPUS + 999_999, MARK)).toEqual([]);
      expect(await employeeRepository.searchActive(CAMPUS, MARK.replace("E", "_"))).toEqual([]);
      expect(await employeeRepository.searchActive(CAMPUS, `${MARK}%`)).toEqual([]);
      expect(await employeeRepository.searchActive(CAMPUS, PAGED)).toHaveLength(20);
    });
  });

  describe("listByIds (what other modules show about the people they named)", () => {
    const byId = (rows) => new Map(rows.map((r) => [Number(r.id), r]));

    it("returns number, name, status and current department of the listed employees, including one who has left", async () => {
      const rows = byId(await employeeRepository.listByIds(CAMPUS, [people.asha.id, people.binu.id, people.deepa.id]));
      expect([...rows.keys()].sort((a, b) => a - b)).toEqual([people.asha.id, people.binu.id, people.deepa.id].sort((a, b) => a - b));
      expect(rows.get(people.asha.id)).toMatchObject({ employee_no: people.asha.no, status: "ACTIVE", full_name: `${MARK} Asha`, department_name: `${MARK} Dept A` });
      expect(rows.get(people.binu.id)).toMatchObject({ employee_no: people.binu.no, status: "ACTIVE", department_name: `${MARK} Dept B` });
      // Deepa has left: she is still described (a record keeps naming her), with no CURRENT department.
      expect(rows.get(people.deepa.id)).toMatchObject({ employee_no: people.deepa.no, status: "LEFT", full_name: `${MARK} Deepa`, department_name: null });
    });

    it("returns only the columns a module may show: no contact details, dates or organization", async () => {
      const [row] = await employeeRepository.listByIds(CAMPUS, [people.asha.id]);
      expect(Object.keys(row).sort()).toEqual(["department_name", "employee_no", "employment_active", "full_name", "id", "status"]);
    });

    it("gives one row per employee, with the department of the OPEN assignment, however long the history is", async () => {
      const made = await add({ name: `${SOLO} Described Mover`, from: "2026-01-05" });
      await employeeRepository.closeOpenAssignment(made.id, "2026-02-28");
      await employeeRepository.insertAssignment({ employeeId: made.id, departmentId: deptB, designationId: desigB, effectiveFrom: "2026-03-01", createdBy: null });
      const rows = await employeeRepository.listByIds(CAMPUS, [made.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ full_name: `${SOLO} Described Mover`, department_name: `${MARK} Dept B`, status: "ACTIVE" });
    });

    it("an employee with no assignment at all is still returned, without a department", async () => {
      const personId = await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${SOLO} Described Unplaced`, createdBy: null });
      const id = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
      const rows = await employeeRepository.listByIds(CAMPUS, [id]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ full_name: `${SOLO} Described Unplaced`, department_name: null, status: "ACTIVE" });
    });

    it("is limited to the campus: the same ids asked from another campus give nothing", async () => {
      expect(await employeeRepository.listByIds(CAMPUS + 999_999, [people.asha.id, people.binu.id])).toEqual([]);
    });

    it("ignores ids that do not exist, and reads nothing for an empty list", async () => {
      const rows = await employeeRepository.listByIds(CAMPUS, [people.chitra.id, 999_999_999]);
      expect(rows.map((r) => Number(r.id))).toEqual([people.chitra.id]);
      expect(await employeeRepository.listByIds(CAMPUS, [999_999_999])).toEqual([]);
      expect(await employeeRepository.listByIds(CAMPUS, [])).toEqual([]);
    });

    it("the same id twice gives the employee once", async () => {
      expect(await employeeRepository.listByIds(CAMPUS, [people.asha.id, people.asha.id])).toHaveLength(1);
    });
  });

  describe("people who worked here before (searchFormerPersons)", () => {
    it("finds a person whose employment ended, with the last Emp No, the end date and the stage of the last term, and not one who works here now", async () => {
      const personId = Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${SOLO} Former`, createdBy: null }));
      const no = nextNo();
      await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, employeeNo: no, joinedOn: "2026-01-05", status: "LEFT", leftOn: "2026-05-31" });
      await add({ name: `${SOLO} Former Still Here` });

      const rows = await employeeRepository.searchFormerPersons(CAMPUS, `${SOLO} Former`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ full_name: `${SOLO} Former`, ended_on: "2026-05-31", last_stage: "PERMANENT" });
      expect(Number(rows[0].person_id)).toBe(personId);
      expect(String(rows[0].employee_no)).toBe(String(no));
      expect(await employeeRepository.searchFormerPersons(CAMPUS + 999_999, `${SOLO} Former`)).toEqual([]);
    });

    it("getPerson gives the campus and name, and a missing person is null", async () => {
      expect(await employeeRepository.getPerson(people.asha.personId)).toMatchObject({ full_name: `${MARK} Asha` });
      expect(Number((await employeeRepository.getPerson(people.asha.personId)).campus_id)).toBe(CAMPUS);
      expect(await employeeRepository.getPerson(999_999_999)).toBeNull();
    });

    it("staff groups: a missing one is null and another campus has none", async () => {
      expect(await employeeRepository.getStaffGroup(999_999_999)).toBeNull();
      expect(await employeeRepository.listStaffGroups(CAMPUS + 999_999)).toEqual([]);
    });
  });

  describe("choice lists and lookups", () => {
    it("lists the active organizations, departments and designations of the campus", async () => {
      const organizations = await employeeRepository.listOrganizations(CAMPUS);
      expect(organizations.map((o) => Number(o.id))).toEqual(expect.arrayContaining([ORG, ORG2]));
      expect(organizations[0]).toHaveProperty("name");

      const departments = await employeeRepository.listDepartments(CAMPUS);
      const mine = departments.find((d) => Number(d.id) === deptC);
      expect(mine).toMatchObject({ name: `${MARK} Dept C` });
      expect(Number(mine.organization_id)).toBe(ORG2);

      const designations = await employeeRepository.listDesignations(CAMPUS);
      expect(Number(designations.find((g) => Number(g.id) === desigC).organization_id)).toBe(ORG2);

      expect(await employeeRepository.listOrganizations(CAMPUS + 999_999)).toEqual([]);
      expect(await employeeRepository.listDepartments(CAMPUS + 999_999)).toEqual([]);
      expect(await employeeRepository.listDesignations(CAMPUS + 999_999)).toEqual([]);
    });

    it("an inactive department or designation is not offered, but can still be looked up as inactive", async () => {
      const department = await insertMaster("departments", ORG, `${SOLO} Closed Dept`);
      const designation = await insertMaster("designations", ORG, `${SOLO} Closed Desig`);
      await db.execute("UPDATE departments SET is_active = 0 WHERE id = ?", [department]);
      await db.execute("UPDATE designations SET is_active = 0 WHERE id = ?", [designation]);
      expect((await employeeRepository.listDepartments(CAMPUS)).some((d) => Number(d.id) === department)).toBe(false);
      expect((await employeeRepository.listDesignations(CAMPUS)).some((g) => Number(g.id) === designation)).toBe(false);
      expect(await employeeRepository.getDepartment(department)).toMatchObject({ is_active: 0 });
      expect(await employeeRepository.getDesignation(designation)).toMatchObject({ is_active: 0 });
    });

    it("getOrganization / getDepartment / getDesignation give what the service's rules need", async () => {
      const organization = await employeeRepository.getOrganization(ORG);
      expect(organization).toMatchObject({ name: "Travancore Medicity Hospital", is_active: 1 });
      expect(Number(organization.campus_id)).toBe(CAMPUS);
      const department = await employeeRepository.getDepartment(deptC);
      expect(department).toMatchObject({ is_active: 1 });
      expect(Number(department.organization_id)).toBe(ORG2);
      const designation = await employeeRepository.getDesignation(desigC);
      expect(designation).toMatchObject({ is_active: 1 });
      expect(Number(designation.organization_id)).toBe(ORG2);
      expect(await employeeRepository.getOrganization(999_999_999)).toBeNull();
      expect(await employeeRepository.getDepartment(999_999_999)).toBeNull();
      expect(await employeeRepository.getDesignation(999_999_999)).toBeNull();
    });
  });

  describe("migration 0031", () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'HR.EMPLOYEE.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    const FOUR = ["HR.EMPLOYEE.ACCESS", "HR.EMPLOYEE.ADD", "HR.EMPLOYEE.EDIT", "HR.EMPLOYEE.VIEW"];

    it("created the four rights in the HR module", async () => {
      const [rows] = await db.query("SELECT code, module FROM permissions WHERE code LIKE 'HR.EMPLOYEE.%' ORDER BY code");
      expect(rows.map((r) => r.code)).toEqual(FOUR);
      expect(new Set(rows.map((r) => r.module))).toEqual(new Set(["HR"]));
    });

    it("gave all four to the Super Administrator and the Administrator, and none to the Viewer", async () => {
      expect(await held("SUPER_ADMIN")).toEqual(FOUR);
      expect(await held("ADMIN")).toEqual(FOUR);
      expect(await held("VIEWER")).toEqual([]);
    });

    it("the number is unique per campus and the list's lookups are indexed", async () => {
      const [rows] = await db.query(
        `SELECT TABLE_NAME AS t, INDEX_NAME AS i, NON_UNIQUE AS non_unique, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
           FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN ('uk_employees_campus_number', 'idx_employees_organization_status', 'idx_employment_assignments_employee', 'idx_persons_campus_name')
          GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY INDEX_NAME`,
      );
      expect(rows.map((r) => `${r.i}(${r.cols})${Number(r.non_unique) === 0 ? " unique" : ""}`)).toEqual([
        "idx_employees_organization_status(organization_id,status)",
        "idx_employment_assignments_employee(employee_id,effective_to)",
        "idx_persons_campus_name(campus_id,full_name)",
        "uk_employees_campus_number(campus_id,employee_no) unique",
      ]);
    });

    it("no column links an employee to a login account (a user account is not an employee)", async () => {
      const [rows] = await db.query(
        "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('persons', 'employees') AND COLUMN_NAME = 'user_id'",
      );
      expect(rows).toEqual([]);
    });
  });
});
