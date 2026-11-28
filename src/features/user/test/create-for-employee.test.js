import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.3" })) }));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn(async () => "$argon2id$hashed"),
  validatePasswordPolicy: vi.fn(() => ({ ok: true })),
}));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn(async () => true), isMailConfigured: vi.fn(() => true) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employee/services/employeeService", () => ({ employeeService: { get: vi.fn() } }));
vi.mock("@/features/user/repositories/userAdminRepository", () => ({
  insertUser: vi.fn(),
  setPersonLink: vi.fn(),
  findUserLinkedToPerson: vi.fn(),
  insertAssignment: vi.fn(),
  listActiveCampuses: vi.fn(),
  listActiveOrganizations: vi.fn(),
  listActiveDepartments: vi.fn(),
}));
vi.mock("@/features/role/repositories/roleRepository", () => ({ getRole: vi.fn(), findRolePermissions: vi.fn(), listRoles: vi.fn() }));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({}));
vi.mock("@/features/auth/repositories/passwordHistoryRepository", () => ({ insert: vi.fn() }));
vi.mock("@/features/auth/services/mfaService", () => ({ mfaService: {} }));
vi.mock("@/features/auth/services/passwordService", () => ({ passwordService: {} }));

const users = await import("@/features/user/repositories/userAdminRepository");
const roles = await import("@/features/role/repositories/roleRepository");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { sendMail, isMailConfigured } = await import("@/lib/mail/mailer");
const { auditService } = await import("@/services/auditService");
const { userService } = await import("@/features/user/services/userService");

const actor = makeActor({ id: 1, permissions: ["USER.ADD", "HR.EMPLOYEE.VIEW"] });
const employee = { id: 5, campus_id: 1, person_id: 50, organization_id: 3, department_id: 30, status: "ACTIVE", full_name: "Anu Thomas", employee_no: "E100", mobile_no: "9876543210" };
const roleActor = makeActor({ id: 1, permissions: ["USER.ADD", "HR.EMPLOYEE.VIEW", "ROLE.EDIT", "TASK.VIEW"] });

beforeEach(() => {
  vi.clearAllMocks();
  employeeService.get.mockResolvedValue(employee);
  users.findUserLinkedToPerson.mockResolvedValue(null);
  users.insertUser.mockResolvedValue(21);
  sendMail.mockResolvedValue(true);
  isMailConfigured.mockReturnValue(true);
  users.listActiveCampuses.mockResolvedValue([{ id: 1, code: "TMC", name: "Travancore Medicity" }]);
  users.listActiveOrganizations.mockResolvedValue([{ id: 3, code: "HOSP", name: "Hospital" }]);
  users.listActiveDepartments.mockResolvedValue([{ id: 30, code: "HR", name: "HR", organization_id: 3 }]);
  roles.getRole.mockResolvedValue({ id: 7, code: "HR_OFFICER", name: "HR Officer", is_active: 1 });
  roles.findRolePermissions.mockResolvedValue([{ code: "TASK.VIEW" }]);
});

describe("userService.createForEmployee", () => {
  it("creates the login, links the person, audits, and emails the generated password", async () => {
    const result = await userService.createForEmployee(actor, 5, { username: "anu.t", email: "anu@example.com" });
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ username: "anu.t", displayName: "Anu Thomas", mustChangePassword: true, passwordHash: "$argon2id$hashed" });
    expect(users.setPersonLink).toHaveBeenCalledWith(21, 50, 1, TX);
    expect(sendMail).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ id: 21, emailed: true, temporaryPassword: null });
    expect(JSON.stringify(auditService.record.mock.calls)).not.toContain(sendMail.mock.calls[0][0].text.match(/password: (\S+)/)[1]);
  });

  it("returns the password once when there is no email", async () => {
    const result = await userService.createForEmployee(actor, 5, { username: "anu.t", email: "" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(result.emailed).toBe(false);
    expect(result.temporaryPassword).toMatch(/.{10,}/);
  });

  it("returns the password when the mail fails", async () => {
    sendMail.mockResolvedValue(false);
    const result = await userService.createForEmployee(actor, 5, { username: "anu.t", email: "anu@example.com" });
    expect(result.emailed).toBe(false);
    expect(result.temporaryPassword).toBeTruthy();
  });

  it("flags mailNotConfigured and returns the password when no mail server is configured", async () => {
    isMailConfigured.mockReturnValue(false);
    const result = await userService.createForEmployee(actor, 5, { username: "anu.t", email: "anu@example.com" });
    expect(sendMail).not.toHaveBeenCalled();
    expect(result).toMatchObject({ emailed: false, mailNotConfigured: true });
    expect(result.temporaryPassword).toBeTruthy();
  });

  it("refuses an employee who already has a login, or no USER.ADD", async () => {
    users.findUserLinkedToPerson.mockResolvedValue({ id: 9, username: "old" });
    await expect(userService.createForEmployee(actor, 5, { username: "anu.t", email: "" })).rejects.toThrow(/already has a login/);
    await expect(userService.createForEmployee(makeActor({ id: 2, permissions: [] }), 5, { username: "anu.t", email: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("gives the chosen role in the same transaction, limited to the employee's own department, and audits it", async () => {
    const result = await userService.createForEmployee(roleActor, 5, { username: "anu.t", email: "", roleId: 7, scopeType: "DEPARTMENT" });
    expect(users.setPersonLink).toHaveBeenCalledWith(21, 50, 1, TX);
    expect(users.insertAssignment).toHaveBeenCalledWith({ userId: 21, roleId: 7, campusId: 1, scopeType: "DEPARTMENT", scopeId: 30, assignedBy: 1 }, TX);
    expect(auditService.record.mock.calls.some(([entry]) => entry.eventType === "PERMISSION_CHANGE" && entry.entityId === 21)).toBe(true);
    expect(result.roleName).toBe("HR Officer");
  });

  it("creates no login at all when the role is refused (no ROLE.EDIT, a role above the actor, or no department)", async () => {
    await expect(userService.createForEmployee(actor, 5, { username: "anu.t", email: "", roleId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    roles.findRolePermissions.mockResolvedValue([{ code: "TASK.VIEW" }, { code: "USER.DELETE" }]);
    await expect(userService.createForEmployee(roleActor, 5, { username: "anu.t", email: "", roleId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    roles.findRolePermissions.mockResolvedValue([{ code: "TASK.VIEW" }]);
    employeeService.get.mockResolvedValue({ ...employee, department_id: null });
    await expect(userService.createForEmployee(roleActor, 5, { username: "anu.t", email: "", roleId: 7, scopeType: "DEPARTMENT" })).rejects.toThrow(/no department/);
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("without a role it assigns nothing", async () => {
    const result = await userService.createForEmployee(roleActor, 5, { username: "anu.t", email: "", roleId: null });
    expect(users.insertAssignment).not.toHaveBeenCalled();
    expect(result.roleName).toBeNull();
  });
});

describe("userService.loginRoleOptions", () => {
  it("offers nothing without ROLE.EDIT, and only roles the actor holds the permissions of", async () => {
    roles.listRoles.mockResolvedValue([{ id: 7, code: "A", name: "A", is_active: 1 }, { id: 8, code: "B", name: "B", is_active: 1 }, { id: 9, code: "C", name: "C", is_active: 0 }]);
    roles.findRolePermissions.mockImplementation(async (id) => (id === 7 ? [{ code: "TASK.VIEW" }] : [{ code: "USER.DELETE" }]));
    expect(await userService.loginRoleOptions(actor)).toEqual([]);
    expect(await userService.loginRoleOptions(roleActor)).toEqual([{ id: 7, code: "A", name: "A" }]);
  });
});
