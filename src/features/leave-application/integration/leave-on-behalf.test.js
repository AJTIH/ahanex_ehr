import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const { leaveApplicationReadService } = await import("@/features/leave-application/services/leaveApplicationReadService");
const { leaveApplicationService } = await import("@/features/leave-application/services/leaveApplicationService");

// Apply on behalf against a real MySQL (migration 0080): HR finds an employee inside the scope of the apply right, gets their leave types, and applies for them
// - for one with a login and for one without. The application shows under the employee's My leave, is recorded as sent by HR (so only HR can withdraw it), a
// past first day needs the phone-sanction note, and an employee outside the scope can neither be found nor applied for. One department pair of this file only.
let CAMPUS;
let ORG;
let CATEGORY;
let DEPARTMENT;
let OTHER_DEPARTMENT;
let DESIGNATION;
let TYPE;
let withLogin; // { employmentId, empNo, personId, userId, actor }
let withoutLogin; // { employmentId, empNo, personId }
let outside; // an employee of another department of the same organization
let hrInDepartment; // HR.LEAVE.APPLY and HR.LEAVE.VIEW for DEPARTMENT only
let hrWide; // an ADMIN: campus-wide
let workflowId;

async function newUser(label) {
  return Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, ?, 'x', 'ACTIVE')", [unique(label).toLowerCase(), label]))[0].insertId);
}

async function newEmployee({ department, login, name }) {
  const personId = Number((await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, name]))[0].insertId);
  const employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  const empNo = nextEmployeeNo();
  const termId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, personId, employmentId, CATEGORY, ORG, empNo]))[0].insertId);
  await db.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2025-01-01')", [termId, ORG, department, DESIGNATION]);
  const person = { employmentId, empNo, personId };
  if (!login) return person;
  const userId = await newUser("it_onbehalf_emp");
  await db.execute("UPDATE users SET person_id = ? WHERE id = ?", [personId, userId]);
  return { ...person, userId, actor: { ...(await actorFor(userId, CAMPUS)), personId } };
}

// A role holding the apply and view rights for one department only, and a user with it.
async function departmentHr(departmentId) {
  const roleId = Number((await db.execute("INSERT INTO roles (code, name, is_system) VALUES (?, ?, 0)", [unique("OB").slice(0, 38), unique("On behalf HR")]))[0].insertId);
  for (const code of ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.APPLY", "CAMPUS.ACCESS"]) await db.execute("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT ?, p.id FROM permissions p WHERE p.code = ?", [roleId, code]);
  const userId = await newUser("it_onbehalf_hr");
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, 'DEPARTMENT', ?)", [userId, roleId, CAMPUS, departmentId]);
  return actorFor(userId, CAMPUS);
}

const apply = (who, patch = {}) => leaveApplicationService.submit(who, { leaveTypeId: TYPE, from: "2030-03-04", to: "2030-03-04", session: "FULL", reason: "Applied by HR", ...patch });
const row = (id) => one("SELECT status, applied_by, employment_id FROM leave_applications WHERE id = ?", [id]);

beforeAll(async () => {
  CAMPUS = await campusId();
  const free = await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? AND NOT EXISTS (SELECT 1 FROM approval_workflows w WHERE w.organization_id = o.id AND w.document_type IN ('LEAVE','LEAVE_DIRECTOR') AND w.is_active = 1) ORDER BY o.id LIMIT 1", [CAMPUS]);
  ORG = Number(free.id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [CAMPUS])).id);
  DEPARTMENT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("OB").slice(0, 28), unique("On behalf dept")]))[0].insertId);
  OTHER_DEPARTMENT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("OB").slice(0, 28), unique("On behalf other dept")]))[0].insertId);
  DESIGNATION = Number((await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("OB").slice(0, 28), unique("On behalf designation")]))[0].insertId);
  TYPE = Number((await db.execute("INSERT INTO leave_types (campus_id, code, name, half_day_allowed, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 1, 'ANY', 0, 1, 'COMMON_DATE')", [CAMPUS, unique("B").slice(-10), unique("On behalf type")]))[0].insertId);
  await db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 0, 0)", [TYPE, CATEGORY]);
  withLogin = await newEmployee({ department: DEPARTMENT, login: true, name: unique("Behalf with login") });
  withoutLogin = await newEmployee({ department: DEPARTMENT, login: false, name: unique("Behalf without login") });
  outside = await newEmployee({ department: OTHER_DEPARTMENT, login: false, name: unique("Behalf outside") });
  for (const person of [withLogin, withoutLogin, outside]) {
    await ledger.insertEntry({ campusId: CAMPUS, employmentId: person.employmentId, leaveTypeId: TYPE, cycleStart: "2030-01-01", entryKind: "CREDIT", days: 120, effectiveOn: "2030-01-01", creditKey: `M:onbehalf:${person.employmentId}`, note: null, createdBy: null });
  }
  hrInDepartment = await departmentHr(DEPARTMENT);
  hrWide = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
  // One organization workflow with a single HR step (a named person), for both leave kinds.
  const stepUser = await newUser("it_onbehalf_step");
  for (const kind of ["LEAVE", "LEAVE_DIRECTOR"]) {
    workflowId = Number((await db.execute("INSERT INTO approval_workflows (campus_id, organization_id, document_type, code, name, scope, is_active) VALUES (?, ?, ?, ?, ?, 'ORGANIZATION', 1)", [CAMPUS, ORG, kind, unique("OB").slice(0, 38), unique("On behalf workflow")]))[0].insertId);
    const versionId = Number((await db.execute("INSERT INTO approval_workflow_versions (workflow_id, version_no, status, published_at) VALUES (?, 1, 'PUBLISHED', NOW(3))", [workflowId]))[0].insertId);
    const stage = Number((await db.execute("INSERT INTO approval_workflow_stages (version_id, stage_no, name, stage_type, completion_rule) VALUES (?, 1, 'HR', 'APPROVAL', 'ANY')", [versionId]))[0].insertId);
    await db.execute("INSERT INTO approval_stage_approvers (stage_id, source, user_id) VALUES (?, 'PERSON', ?)", [stage, stepUser]);
  }
});
afterAll(async () => {
  await db.execute("UPDATE approval_workflows SET is_active = 0 WHERE organization_id = ? AND document_type IN ('LEAVE','LEAVE_DIRECTOR')", [ORG]);
  await closePool();
});

describe("finding the employee", () => {
  it("finds people of the department by Emp No or name, and never one outside the scope of the apply right", async () => {
    const byNo = await leaveApplicationReadService.searchEmployees(hrInDepartment, String(withLogin.empNo));
    expect(byNo.map((p) => p.employmentId)).toContain(withLogin.employmentId);
    expect(byNo[0]).toMatchObject({ empNo: withLogin.empNo });
    expect(byNo[0]).not.toHaveProperty("empId");
    const byName = await leaveApplicationReadService.searchEmployees(hrInDepartment, "Behalf without");
    expect(byName.map((p) => p.employmentId)).toContain(withoutLogin.employmentId);
    expect((await leaveApplicationReadService.searchEmployees(hrInDepartment, "Behalf outside")).map((p) => p.employmentId)).not.toContain(outside.employmentId);
    expect((await leaveApplicationReadService.searchEmployees(hrWide, "Behalf outside")).map((p) => p.employmentId)).toContain(outside.employmentId);
  });

  it("refuses the search to someone without the apply right", async () => {
    await expect(leaveApplicationReadService.searchEmployees(withLogin.actor, "Behalf")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("gives the employee's leave types for the sheet, and 'not found' for someone outside the scope", async () => {
    const options = await leaveApplicationReadService.getApplyOptions(hrInDepartment, withoutLogin.employmentId);
    expect(options.employee).toEqual({ employmentId: withoutLogin.employmentId, empNo: withoutLogin.empNo, fullName: expect.any(String) });
    expect(options.types.map((t) => t.leaveTypeId)).toContain(TYPE);
    await expect(leaveApplicationReadService.getApplyOptions(hrInDepartment, outside.employmentId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("applying on behalf", () => {
  it("HR applies for an employee with a login: it is recorded as sent by HR and shows under the employee's My leave", async () => {
    const sent = await apply(hrInDepartment, { employmentId: withLogin.employmentId, from: "2030-03-04", to: "2030-03-04" });
    const written = await row(sent.applicationId);
    expect(written.status).toBe("PENDING");
    expect(Number(written.employment_id)).toBe(withLogin.employmentId);
    expect(Number(written.applied_by)).toBe(hrInDepartment.id);
    const mine = await leaveApplicationReadService.getMyLeave(withLogin.actor, { year: 2030 });
    expect(mine.items.map((i) => i.id)).toContain(sent.applicationId);
    expect(mine.items.find((i) => i.id === sent.applicationId).canWithdraw).toBe(false); // only HR, who sent it, can take it back
  });

  it("HR applies for an employee with no login at all", async () => {
    const sent = await apply(hrInDepartment, { employmentId: withoutLogin.employmentId, from: "2030-03-05", to: "2030-03-05" });
    expect(Number((await row(sent.applicationId)).employment_id)).toBe(withoutLogin.employmentId);
    expect(Number((await row(sent.applicationId)).applied_by)).toBe(hrInDepartment.id);
  });

  it("only the HR user who sent it can withdraw it; the employee cannot", async () => {
    const sent = await apply(hrInDepartment, { employmentId: withLogin.employmentId, from: "2030-03-06", to: "2030-03-06" });
    await expect(leaveApplicationService.withdraw(withLogin.actor, sent.applicationId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(leaveApplicationService.withdraw(hrInDepartment, sent.applicationId)).resolves.toMatchObject({ ok: true });
    expect((await row(sent.applicationId)).status).toBe("WITHDRAWN");
  });

  it("refuses an employee outside the scope of the apply right, and writes nothing", async () => {
    await expect(apply(hrInDepartment, { employmentId: outside.employmentId, from: "2030-03-07", to: "2030-03-07" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(Number((await one("SELECT COUNT(*) AS n FROM leave_applications WHERE employment_id = ? AND from_date = '2030-03-07'", [outside.employmentId])).n)).toBe(0);
    const sent = await apply(hrWide, { employmentId: outside.employmentId, from: "2030-03-07", to: "2030-03-07" }); // campus-wide HR may
    expect(Number((await row(sent.applicationId)).employment_id)).toBe(outside.employmentId);
  });

  it("a first day in the past needs the phone-sanction note, like a self application (the preview says so until the note is given)", async () => {
    const past = { employmentId: withLogin.employmentId, leaveTypeId: TYPE, from: "2026-01-06", to: "2026-01-06", session: "FULL", reason: "Applied by HR" };
    const without = await leaveApplicationService.preview(hrInDepartment, past);
    expect(without.errors.join(" ")).toMatch(/sanctioned/i);
    const withNote = await leaveApplicationService.preview(hrInDepartment, { ...past, sanctionNote: "Sr. Mary by phone on the day" });
    expect(withNote.errors.join(" ")).not.toMatch(/sanctioned/i);
    expect(withNote.flags.map((f) => f.code)).toContain("PROVISIONAL");
    await expect(apply(hrInDepartment, past)).rejects.toThrow();
    expect(Number((await one("SELECT COUNT(*) AS n FROM leave_applications WHERE employment_id = ? AND from_date = '2026-01-06'", [withLogin.employmentId])).n)).toBe(0);
  });

  it("an employee cannot apply for another employee with the right missing", async () => {
    await expect(apply(withLogin.actor, { employmentId: withoutLogin.employmentId, from: "2030-03-08", to: "2030-03-08" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
