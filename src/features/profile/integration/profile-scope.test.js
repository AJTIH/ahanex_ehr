import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee, nextEmployeeNo } from "../../../../test-support/employees.js";

afterAll(closePool);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MARK = unique("PROFSC");

let CAMPUS;
let ORG; // the hospital
let ORG2; // the dental college
let deptA;
let deptC; // of ORG2
let desigA;
let desigC; // of ORG2

async function insertMaster(table, organizationId, name) {
  const [result] = await db.execute(`INSERT INTO ${table} (organization_id, code, name) VALUES (?, ?, ?)`, [organizationId, unique("PS").slice(0, 28), name]);
  return Number(result.insertId);
}

async function addPerson(name) {
  return Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: `${MARK} ${name}`, mobileNo: null, email: null, createdBy: null }));
}

async function place(employeeId, { organizationId, departmentId, designationId, from = "2026-01-05" }) {
  return Number(await employeeRepository.insertAssignment({ employeeId, organizationId, departmentId, designationId, effectiveFrom: from, createdBy: null }));
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE code = 'TMH'")).id);
  ORG2 = Number((await one("SELECT id FROM organizations WHERE code = 'TDC'")).id);
  deptA = await insertMaster("departments", ORG, `${MARK} Dept A`);
  deptC = await insertMaster("departments", ORG2, `${MARK} Dept C`);
  desigA = await insertMaster("designations", ORG, `${MARK} Desig A`);
  desigC = await insertMaster("designations", ORG2, `${MARK} Desig C`);
});

describe("profileRepository.getPerson / getPersonIdOfEmployee", () => {
  it("reads a person and maps an employee id to its person and campus", async () => {
    const personId = await addPerson("Reader");
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
    const person = await profileRepository.getPerson(personId);
    expect(person).toMatchObject({ campus_id: CAMPUS, full_name: `${MARK} Reader` });
    expect(Number(person.id)).toBe(personId);
    const mapped = await profileRepository.getPersonIdOfEmployee(employeeId);
    expect(Number(mapped.person_id)).toBe(personId);
    expect(Number(mapped.campus_id)).toBe(CAMPUS);
    expect(await profileRepository.getPerson(999_999_999)).toBeNull();
    expect(await profileRepository.getPersonIdOfEmployee(999_999_999)).toBeNull();
  });
});

describe("profileRepository.getCurrentTerm: the record every scope check uses", () => {
  it("returns the term with its Emp No / Emp ID, organization, open placement and dates as text", async () => {
    const personId = await addPerson("Single");
    const no = nextEmployeeNo();
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, employeeNo: no, termStart: "2026-02-10" });
    await place(employeeId, { organizationId: ORG, departmentId: deptA, designationId: desigA });
    const term = await profileRepository.getCurrentTerm(personId);
    expect(Number(term.employee_id)).toBe(employeeId);
    expect(Number(term.employee_no)).toBe(no);
    expect(Number(term.emp_id)).toBe(no + 10_000_000_000);
    expect(term.status).toBe("ACTIVE");
    expect(Number(term.organization_id)).toBe(ORG);
    expect(Number(term.department_id)).toBe(deptA);
    expect(term.department_name).toBe(`${MARK} Dept A`);
    expect(Number(term.designation_id)).toBe(desigA);
    expect(term.designation_name).toBe(`${MARK} Desig A`);
    expect(term.term_start).toMatch(DAY);
    expect(term.term_start).toBe("2026-02-10");
    expect(term.term_end).toBeNull();
  });

  it("returns null for a person with no employment", async () => {
    expect(await profileRepository.getCurrentTerm(await addPerson("Nobody"))).toBeNull();
  });

  it("still returns a term that has no placement, with no department or designation", async () => {
    const personId = await addPerson("Unplaced");
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
    const term = await profileRepository.getCurrentTerm(personId);
    expect(Number(term.employee_id)).toBe(employeeId);
    expect(term.department_id).toBeNull();
    expect(term.designation_id).toBeNull();
  });

  it("follows the ACTIVE term when a person has two terms in two organizations", async () => {
    const personId = await addPerson("Moved");
    const first = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG, termStart: "2025-01-01" });
    await place(first, { organizationId: ORG, departmentId: deptA, designationId: desigA, from: "2025-01-01" });
    // The first term ends (renewed) and a second one starts in the other organization, in the same employment.
    const [[old]] = await db.execute("SELECT employment_id, employment_category_id FROM employees WHERE id = ?", [first]);
    await db.execute("UPDATE employees SET status = 'CLOSED', closed_reason = 'RENEWED', term_end = '2025-12-31' WHERE id = ?", [first]);
    await employeeRepository.closeOpenAssignment(first, "2025-12-31");
    const [result] = await db.execute(
      `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, previous_employee_id)
       VALUES (?, ?, ?, ?, ?, ?, '2026-01-01', ?)`,
      [CAMPUS, personId, old.employment_id, old.employment_category_id, ORG2, nextEmployeeNo(), first],
    );
    const second = Number(result.insertId);
    await place(second, { organizationId: ORG2, departmentId: deptC, designationId: desigC, from: "2026-01-01" });

    const term = await profileRepository.getCurrentTerm(personId);
    expect(Number(term.employee_id)).toBe(second);
    expect(term.status).toBe("ACTIVE");
    expect(Number(term.organization_id)).toBe(ORG2);
    expect(Number(term.department_id)).toBe(deptC);
  });

  it("follows the most recent term for a person who LEFT", async () => {
    const personId = await addPerson("Left");
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG2, status: "LEFT", leftOn: "2026-03-01", termStart: "2026-01-05" });
    await place(employeeId, { organizationId: ORG2, departmentId: deptC, designationId: desigC });
    await employeeRepository.closeOpenAssignment(employeeId, "2026-03-01");
    const term = await profileRepository.getCurrentTerm(personId);
    expect(Number(term.employee_id)).toBe(employeeId);
    expect(term.status).toBe("LEFT");
    // The latest assignment is closed but still names where the person worked last.
    expect(Number(term.organization_id)).toBe(ORG2);
    expect(Number(term.department_id)).toBe(deptC);
  });

  it("prefers the open assignment over a closed one", async () => {
    const personId = await addPerson("Transferred");
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
    await place(employeeId, { organizationId: ORG, departmentId: deptA, designationId: desigA, from: "2026-01-05" });
    await employeeRepository.closeOpenAssignment(employeeId, "2026-02-01");
    await place(employeeId, { organizationId: ORG, departmentId: deptA, designationId: desigA, from: "2026-02-02" });
    const term = await profileRepository.getCurrentTerm(personId);
    expect(Number(term.department_id)).toBe(deptA);
  });
});
