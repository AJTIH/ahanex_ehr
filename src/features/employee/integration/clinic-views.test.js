import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

afterAll(closePool);

// The views Ahanex Clinic reads (migration 0041). They are a contract: these tests pin the columns Clinic relies on.
let CAMPUS;
let ORG;
let departmentId;
let designationId;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = (await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id;
  const [dept] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("CV").slice(0, 28), "Clinic view department"]);
  departmentId = Number(dept.insertId);
  const [desig] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("CV").slice(0, 28), "Clinic view designation"]);
  designationId = Number(desig.insertId);
});

async function addEmployee({ name, withAssignment = true }) {
  const personId = Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: name, mobileNo: "9999999999", email: "private@example.test", createdBy: null }));
  const id = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
  if (withAssignment) await employeeRepository.insertAssignment({ employeeId: id, departmentId, designationId, effectiveFrom: "2026-01-05", createdBy: null });
  return id;
}

const viewRow = (id) => one("SELECT * FROM v_clinic_employees WHERE id = ?", [id]);

describe("v_clinic_employees", () => {
  it("lists an ACTIVE employee with their name and current department and designation", async () => {
    const id = await addEmployee({ name: "Clinic View Active" });
    expect(await viewRow(id)).toMatchObject({
      id,
      campus_id: CAMPUS,
      organization_id: ORG,
      full_name: "Clinic View Active",
      status: "ACTIVE",
      left_on: null,
      department_id: departmentId,
      designation_id: designationId,
    });
  });

  it("shows status LEFT and left_on for an employee who has left", async () => {
    const id = await addEmployee({ name: "Clinic View Left" });
    await db.execute("UPDATE employees SET status = 'LEFT', left_on = '2026-06-30' WHERE id = ?", [id]);
    expect(await viewRow(id)).toMatchObject({ status: "LEFT" });
    expect((await viewRow(id)).left_on).toBeTruthy();
  });

  it("still lists an employee with no current assignment, with NULL department and designation", async () => {
    const id = await addEmployee({ name: "Clinic View No Assignment", withAssignment: false });
    expect(await viewRow(id)).toMatchObject({ id, department_id: null, designation_id: null });
  });

  it("returns only the current assignment (a closed one does not duplicate the employee)", async () => {
    const id = await addEmployee({ name: "Clinic View Moved" });
    await db.execute("UPDATE employment_assignments SET effective_to = '2026-03-01' WHERE employee_id = ?", [id]);
    await employeeRepository.insertAssignment({ employeeId: id, departmentId, designationId, effectiveFrom: "2026-03-02", createdBy: null });
    const [rows] = await db.query("SELECT id FROM v_clinic_employees WHERE id = ?", [id]);
    expect(rows).toHaveLength(1);
  });

  it("exposes no sensitive or contact columns", async () => {
    const [columns] = await db.query("SHOW COLUMNS FROM v_clinic_employees");
    expect(columns.map((c) => c.Field).sort()).toEqual(
      ["campus_id", "department_id", "designation_id", "employee_no", "full_name", "id", "joined_on", "left_on", "organization_id", "status"].sort(),
    );
  });
});

describe("the other Clinic views", () => {
  it.each([
    ["v_clinic_campuses", ["code", "id", "is_active", "name"]],
    ["v_clinic_organizations", ["campus_id", "code", "id", "is_active", "name"]],
    ["v_clinic_departments", ["code", "id", "is_active", "name", "organization_id", "parent_department_id"]],
    ["v_clinic_designations", ["code", "id", "is_active", "name", "organization_id"]],
  ])("%s has exactly the agreed columns", async (view, expected) => {
    const [columns] = await db.query(`SHOW COLUMNS FROM ${view}`);
    expect(columns.map((c) => c.Field).sort()).toEqual(expected);
  });

  it("v_clinic_departments lists the department created for this test", async () => {
    expect(await one("SELECT organization_id, name FROM v_clinic_departments WHERE id = ?", [departmentId])).toMatchObject({ organization_id: ORG, name: "Clinic view department" });
  });
});
