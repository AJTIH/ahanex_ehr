import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fieldRepository from "@/features/profile/completion/repositories/completionFieldRepository";
import * as queryRepository from "@/features/profile/completion/repositories/completionQueryRepository";
import { db } from "@/lib/db/mysql";
import { seedProfileCompletionFields } from "../../../../../database/seeds/profile-completion-fields.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../../test-support/employees.js";

afterAll(closePool);

// Needs the throwaway chams_test database with migration 0060 applied (npm run test:integration).
const MARK = unique("COMPL");

let CAMPUS;
let SCRATCH; // a campus made for this file, so changing the ticks never touches the real checklist
let ORG;
let ORG2;
let deptA;
let creatorId;

async function insertMaster(table, organizationId, name) {
  const [result] = await db.execute(`INSERT INTO ${table} (organization_id, code, name) VALUES (?, ?, ?)`, [organizationId, unique("CP").slice(0, 28), name]);
  return Number(result.insertId);
}

async function addEmployee(name, { organizationId = ORG, departmentId = deptA, status = "ACTIVE", createdBy = null } = {}) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name, mobile_no, created_by) VALUES (?, ?, '9876543210', ?)", [CAMPUS, `${MARK} ${name}`, createdBy]);
  const personId = Number(person.insertId);
  const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId, status, leftOn: status === "LEFT" ? "2026-03-01" : null });
  const [desg] = await db.execute("SELECT id FROM designations WHERE organization_id = ? LIMIT 1", [organizationId]);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-01-05')", [employeeId, organizationId, departmentId, desg[0].id]);
  return { personId, employeeId };
}

const ours = (rows) => rows.filter((row) => String(row.full_name).startsWith(MARK));
const ALL = { sql: "1 = 1", params: [] };

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE code = 'TMH'")).id);
  ORG2 = Number((await one("SELECT id FROM organizations WHERE code = 'TDC'")).id);
  deptA = await insertMaster("departments", ORG, `${MARK} Dept A`);
  await insertMaster("designations", ORG, `${MARK} Desig A`);
  await insertMaster("designations", ORG2, `${MARK} Desig C`);
  await insertMaster("departments", ORG2, `${MARK} Dept C`);
  const [campus] = await db.execute("INSERT INTO campuses (code, name) VALUES (?, ?)", [MARK.slice(0, 20), `${MARK} scratch`]);
  SCRATCH = Number(campus.insertId);
  creatorId = await createUserWithRole({ roleCode: "VIEWER" });
});

describe("profile_completion_fields seed", () => {
  it("seeds 15 fields, 8 counted, 2 doctor-only, in sort order", async () => {
    await seedProfileCompletionFields(db, SCRATCH);
    const rows = await fieldRepository.listByCampus(SCRATCH);
    expect(rows).toHaveLength(15);
    expect(rows.filter((r) => Number(r.counts) === 1)).toHaveLength(8);
    expect(rows.filter((r) => Number(r.doctor_only) === 1).map((r) => r.field_code)).toEqual(["DOCTOR_TYPE", "COUNCIL_REGISTRATION"]);
    const orders = rows.map((r) => Number(r.sort_order));
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });

  it("running it again changes nothing, and never resets a tick HR changed", async () => {
    await fieldRepository.setLevel(SCRATCH, "GRADE", 0, null);
    await seedProfileCompletionFields(db, SCRATCH);
    expect(await fieldRepository.listByCampus(SCRATCH)).toHaveLength(15);
    expect(Number((await fieldRepository.getByCode(SCRATCH, "GRADE")).level_no)).toBe(0);
  });
});

describe("completionFieldRepository", () => {
  it("lists only the given campus", async () => {
    const rows = await fieldRepository.listByCampus(SCRATCH);
    expect(rows.every((r) => r.field_code)).toBe(true);
    expect(await fieldRepository.listByCampus(999_999_999)).toEqual([]);
  });

  it("getByCode returns the row, or null for an unknown code or another campus", async () => {
    expect(await fieldRepository.getByCode(SCRATCH, "DOB")).toMatchObject({ field_code: "DOB", label: "Date of birth", section: "PERSONAL" });
    expect(await fieldRepository.getByCode(SCRATCH, "NOPE")).toBeNull();
    expect(await fieldRepository.getByCode(999_999_999, "DOB")).toBeNull();
  });

  it("setLevel moves one field between levels, keeps counts in step, records who, and touches no other field or campus", async () => {
    expect(await fieldRepository.setLevel(SCRATCH, "PRESENT_ADDRESS", 2, creatorId)).toBe(true);
    const row = await fieldRepository.getByCode(SCRATCH, "PRESENT_ADDRESS");
    expect([Number(row.level_no), Number(row.counts)]).toEqual([2, 1]);
    expect(Number((await one("SELECT updated_by FROM profile_completion_fields WHERE campus_id = ? AND field_code = 'PRESENT_ADDRESS'", [SCRATCH])).updated_by)).toBe(creatorId);
    expect(Number((await fieldRepository.getByCode(SCRATCH, "DOB")).level_no)).toBe(1);
    expect(await fieldRepository.setLevel(SCRATCH, "PRESENT_ADDRESS", 0, creatorId)).toBe(true);
    const off = await fieldRepository.getByCode(SCRATCH, "PRESENT_ADDRESS");
    expect([Number(off.level_no), Number(off.counts)]).toEqual([0, 0]);
  });

  it("setLevel reports false for an unknown field", async () => {
    expect(await fieldRepository.setLevel(SCRATCH, "NOPE", 1, null)).toBe(false);
  });
});

describe("completionQueryRepository.listFacts", () => {
  it("returns an active employee with the facts the rules read, and who entered them", async () => {
    const { personId, employeeId } = await addEmployee("Facts", { createdBy: creatorId });
    await db.execute("INSERT INTO person_profiles (person_id, date_of_birth, gender, is_doctor) VALUES (?, '1990-04-05', 'FEMALE', 1)", [personId]);
    await db.execute("INSERT INTO person_addresses (person_id, kind, line1) VALUES (?, 'PERMANENT', 'Street 1')", [personId]);
    const row = ours(await queryRepository.listFacts(CAMPUS, ALL)).find((r) => Number(r.employee_id) === employeeId);
    expect(row).toMatchObject({ date_of_birth: "1990-04-05", gender: "FEMALE", mobile_no: "9876543210" });
    expect(Number(row.is_doctor)).toBe(1);
    expect(Number(row.has_permanent)).toBe(1);
    expect(Number(row.has_present)).toBe(0);
    expect(Number(row.language_count)).toBe(0);
    expect(row.entered_by).toBe(String((await one("SELECT display_name FROM users WHERE id = ?", [creatorId])).display_name));
  });

  it("a person with no profile row still appears, with empty facts, and 'System' when nobody entered them", async () => {
    const { employeeId } = await addEmployee("Bare");
    const row = ours(await queryRepository.listFacts(CAMPUS, ALL)).find((r) => Number(r.employee_id) === employeeId);
    expect(row.date_of_birth).toBeNull();
    expect(row.gender).toBeNull();
    expect(Number(row.is_doctor)).toBe(0);
    expect(row.entered_by).toBe("System");
  });

  it("counts languages and only ACTIVE registrations", async () => {
    const { personId, employeeId } = await addEmployee("Lists");
    await db.execute("INSERT INTO person_languages (person_id, language_code, can_read) VALUES (?, 'ENGLISH', 1), (?, 'HINDI', 1)", [personId, personId]);
    const council = await one("SELECT id FROM registration_councils LIMIT 1");
    if (council) {
      await db.execute("INSERT INTO person_registrations (person_id, registration_council_id, registration_no, is_active) VALUES (?, ?, ?, 1), (?, ?, ?, 0)", [personId, council.id, `${MARK}-1`, personId, council.id, `${MARK}-2`]);
    }
    const row = ours(await queryRepository.listFacts(CAMPUS, ALL)).find((r) => Number(r.employee_id) === employeeId);
    expect(Number(row.language_count)).toBe(2);
    if (council) expect(Number(row.registration_count)).toBe(1);
  });

  it("leaves out employees who have left", async () => {
    const { employeeId } = await addEmployee("Gone", { status: "LEFT" });
    expect(ours(await queryRepository.listFacts(CAMPUS, ALL)).some((r) => Number(r.employee_id) === employeeId)).toBe(false);
  });

  it("applies the data scope in SQL: an organization-scoped caller sees only that organization", async () => {
    const inside = await addEmployee("InOrg");
    const [dept2] = await db.execute("SELECT id FROM departments WHERE organization_id = ? LIMIT 1", [ORG2]);
    const outside = await addEmployee("OutOrg", { organizationId: ORG2, departmentId: dept2[0].id });
    const scoped = ours(await queryRepository.listFacts(CAMPUS, { sql: "e.organization_id IN (?)", params: [ORG] })).map((r) => Number(r.employee_id));
    expect(scoped).toContain(inside.employeeId);
    expect(scoped).not.toContain(outside.employeeId);
    const byDept = ours(await queryRepository.listFacts(CAMPUS, { sql: "a.department_id IN (?)", params: [deptA] })).map((r) => Number(r.employee_id));
    expect(byDept).toContain(inside.employeeId);
    expect(byDept).not.toContain(outside.employeeId);
  });

  it("is limited to the given campus", async () => {
    expect(await queryRepository.listFacts(SCRATCH, ALL)).toEqual([]);
  });
});
