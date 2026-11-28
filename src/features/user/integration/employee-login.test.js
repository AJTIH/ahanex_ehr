import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn(async () => true), isMailConfigured: vi.fn(() => false) }));
vi.mock("@/lib/auth/password", async (importOriginal) => ({ ...(await importOriginal()), hashPassword: vi.fn(async () => "$argon2id$integration-test") }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({
  hrPolicyService: { getPolicy: vi.fn(async () => ({ reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60 })) },
}));

const { userService } = await import("@/features/user/services/userService");
const { employmentService } = await import("@/features/employee/services/employmentService");

// "Create login" from the Employees list, with a role, and the ways the link to the employee is shown - against a real MySQL, as a signed-in person.
const TAG = unique("LOGIN");
let CAMPUS;
let placement;
let contractCategory;
let admin; // SUPER_ADMIN
let limited; // USER.ADD + ROLE.EDIT + the employee View right, and nothing else
let noRoleRight; // USER.ADD + the employee View right, but not ROLE.EDIT
let limitedRole;
let noRoleRightRole;
let grantableRole; // a role made only of rights `limited` holds
let aboveRole; // a role with a right `limited` does not hold
const created = { users: [], roles: [] };

const newEmployee = async (label) => {
  const personId = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, `${TAG} ${label}`]))[0].insertId;
  const made = await withTransaction((conn) => employmentService.engage(conn, { id: null, activeCampusId: CAMPUS }, { personId, categoryId: contractCategory, startedOn: "2026-06-01", staffGroupId: null, ...placement }));
  return { employeeId: Number(made.employeeId), employeeNo: Number(made.employeeNo), personId: Number(personId) };
};
const username = () => unique("it_login").toLowerCase();

async function makeRole(label, permissionCodes) {
  const code = unique(label);
  const [role] = await db.execute("INSERT INTO roles (code, name, is_active) VALUES (?, ?, 1)", [code, `IT ${label}`]);
  await db.query("INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code IN (?)", [role.insertId, permissionCodes]);
  created.roles.push(Number(role.insertId));
  return Number(role.insertId);
}
async function userWith(roleId) {
  const [user] = await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'IT limited', 'x', 'ACTIVE')", [username()]);
  await db.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id) VALUES (?, ?, ?)", [user.insertId, roleId, CAMPUS]);
  created.users.push(Number(user.insertId));
  return Number(user.insertId);
}

beforeAll(async () => {
  CAMPUS = await campusId();
  const dept = await one("SELECT d.id, d.organization_id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.id LIMIT 1", [CAMPUS]);
  const org = Number(dept.organization_id);
  const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
  placement = { organizationId: org, departmentId: Number(dept.id), designationId: desg };
  contractCategory = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'CONTRACT' AND is_active = 1 ORDER BY id LIMIT 1", [CAMPUS])).id);

  admin = await actorFor(await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS }), CAMPUS);
  limitedRole = await makeRole("LIMITED", ["USER.ADD", "ROLE.EDIT", "HR.EMPLOYEE.VIEW", "TASK.VIEW"]);
  noRoleRightRole = await makeRole("NOROLE", ["USER.ADD", "HR.EMPLOYEE.VIEW"]);
  grantableRole = await makeRole("GRANTABLE", ["TASK.VIEW"]);
  aboveRole = await makeRole("ABOVE", ["TASK.VIEW", "FILE.MANAGE"]);
  limited = await actorFor(await userWith(limitedRole), CAMPUS);
  noRoleRight = await actorFor(await userWith(noRoleRightRole), CAMPUS);
});
afterAll(async () => {
  // The test database is shared by the other files of this run: leave no role behind that they could count.
  for (const id of created.users) await db.execute("DELETE FROM user_role_assignments WHERE user_id = ?", [id]);
  for (const id of created.roles) {
    await db.execute("DELETE FROM user_role_assignments WHERE role_id = ?", [id]);
    await db.execute("DELETE FROM role_permissions WHERE role_id = ?", [id]);
    await db.execute("DELETE FROM roles WHERE id = ?", [id]);
  }
  await closePool();
});

const userOf = (name) => one("SELECT id, person_id, status, must_change_password FROM users WHERE username = ?", [name]);
const assignmentsOf = async (userId) => (await db.query("SELECT role_id, campus_id, scope_type, scope_id FROM user_role_assignments WHERE user_id = ?", [userId]))[0];

describe("userService.createForEmployee", () => {
  it("creates the login, links it to the employee's person and gives the chosen role in the same step", async () => {
    const employee = await newEmployee("Both");
    const name = username();
    const result = await userService.createForEmployee(admin, employee.employeeId, { username: name, email: "", roleId: grantableRole, scopeType: "CAMPUS" });
    expect(result).toMatchObject({ username: name, roleName: "IT GRANTABLE", emailed: false });
    expect(result.temporaryPassword).toBeTruthy();
    const user = await userOf(name);
    expect(Number(user.person_id)).toBe(employee.personId); // linked to the employee
    expect(user.status).toBe("ACTIVE");
    expect(Number(user.must_change_password)).toBe(1);
    expect(await assignmentsOf(user.id)).toEqual([{ role_id: grantableRole, campus_id: CAMPUS, scope_type: "CAMPUS", scope_id: null }]);
    const audited = await one("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'users' AND entity_id = ? AND event_type = 'PERMISSION_CHANGE'", [user.id]);
    expect(Number(audited.n)).toBe(1);
  });

  it("limits the role to the employee's own organization, department or records", async () => {
    const org = await newEmployee("Org");
    const dept = await newEmployee("Dept");
    const self = await newEmployee("Self");
    const names = { org: username(), dept: username(), self: username() };
    await userService.createForEmployee(admin, org.employeeId, { username: names.org, email: "", roleId: grantableRole, scopeType: "ORGANIZATION" });
    await userService.createForEmployee(admin, dept.employeeId, { username: names.dept, email: "", roleId: grantableRole, scopeType: "DEPARTMENT" });
    await userService.createForEmployee(admin, self.employeeId, { username: names.self, email: "", roleId: grantableRole, scopeType: "SELF" });
    expect((await assignmentsOf((await userOf(names.org)).id))[0]).toMatchObject({ scope_type: "ORGANIZATION", scope_id: placement.organizationId });
    expect((await assignmentsOf((await userOf(names.dept)).id))[0]).toMatchObject({ scope_type: "DEPARTMENT", scope_id: placement.departmentId });
    expect((await assignmentsOf((await userOf(names.self)).id))[0]).toMatchObject({ scope_type: "SELF", scope_id: null });
  });

  it("creates a login with no role when none is chosen", async () => {
    const employee = await newEmployee("NoRole");
    const name = username();
    const result = await userService.createForEmployee(admin, employee.employeeId, { username: name, email: "", roleId: null });
    expect(result.roleName).toBeNull();
    expect(await assignmentsOf((await userOf(name)).id)).toEqual([]);
  });

  it("creates NOTHING when the role is refused: no ROLE.EDIT, a role above the actor, or Super Administrator limited to a department", async () => {
    const employee = await newEmployee("Refused");
    const a = username();
    await expect(userService.createForEmployee(noRoleRight, employee.employeeId, { username: a, email: "", roleId: grantableRole })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const b = username();
    await expect(userService.createForEmployee(limited, employee.employeeId, { username: b, email: "", roleId: aboveRole })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const superAdminRole = Number((await one("SELECT id FROM roles WHERE code = 'SUPER_ADMIN'")).id);
    const c = username();
    await expect(userService.createForEmployee(admin, employee.employeeId, { username: c, email: "", roleId: superAdminRole, scopeType: "DEPARTMENT" })).rejects.toThrow(/whole campus/);
    for (const name of [a, b, c]) expect(await userOf(name)).toBeNull();
    expect(await one("SELECT id FROM users WHERE person_id = ?", [employee.personId])).toBeNull(); // the employee is still without a login
  });

  it("a person who may add logins but not roles can still create one without a role, and gets the same employee once only", async () => {
    const employee = await newEmployee("Twice");
    const first = username();
    await userService.createForEmployee(noRoleRight, employee.employeeId, { username: first, email: "" });
    await expect(userService.createForEmployee(noRoleRight, employee.employeeId, { username: username(), email: "" })).rejects.toThrow(/already has a login/);
  });

  it("is refused for someone without USER.ADD", async () => {
    const employee = await newEmployee("Denied");
    const nobody = await actorFor((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'None', 'x', 'ACTIVE')", [username()]))[0].insertId, CAMPUS);
    await expect(userService.createForEmployee(nobody, employee.employeeId, { username: username(), email: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("userService.loginRoleOptions", () => {
  it("offers every active role to a Super Administrator, only the grantable ones to a limited person, and none without ROLE.EDIT", async () => {
    const all = await userService.loginRoleOptions(admin);
    expect(all.map((r) => r.id)).toEqual(expect.arrayContaining([grantableRole, aboveRole]));
    const mine = await userService.loginRoleOptions(limited);
    expect(mine.map((r) => r.id)).toContain(grantableRole);
    expect(mine.map((r) => r.id)).not.toContain(aboveRole); // it holds FILE.MANAGE, which this person does not
    expect(await userService.loginRoleOptions(noRoleRight)).toEqual([]);
  });
});

describe("how the link to the employee is shown", () => {
  it("the Users list carries the linked person and the Emp No, and nothing for a login with no employee", async () => {
    const employee = await newEmployee("Listed");
    const name = username();
    await userService.createForEmployee(admin, employee.employeeId, { username: name, email: "" });
    const rows = await userAdminRepository.listUsers();
    const linked = rows.find((r) => r.username === name);
    expect(Number(linked.person_id)).toBe(employee.personId);
    expect(Number(linked.employee_no)).toBe(employee.employeeNo);
    const unlinked = rows.find((r) => Number(r.id) === created.users[0]);
    expect(unlinked.person_id).toBeNull();
    expect(unlinked.employee_no).toBeNull();
  });

  it("the Linked employee picker always lists the person already linked, first, and never a person linked to another login", async () => {
    const mine = await newEmployee("Mine");
    const taken = await newEmployee("Taken");
    const mineName = username();
    const takenName = username();
    await userService.createForEmployee(admin, mine.employeeId, { username: mineName, email: "" });
    await userService.createForEmployee(admin, taken.employeeId, { username: takenName, email: "" });
    const myUser = Number((await userOf(mineName)).id);
    const rows = await userAdminRepository.listLinkablePersons(CAMPUS, myUser);
    expect(Number(rows[0].id)).toBe(mine.personId); // first, however the others sort
    expect(Number(rows[0].employee_no)).toBe(mine.employeeNo);
    expect(rows.map((r) => Number(r.id))).not.toContain(taken.personId);
    const viaService = await userService.linkablePersons(admin, myUser);
    expect(viaService[0]).toEqual({ id: mine.personId, name: `${TAG} Mine`, employeeNo: mine.employeeNo });
  });
});
