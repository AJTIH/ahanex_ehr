import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.3" })) }));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn(async () => "$argon2id$hashed"),
  validatePasswordPolicy: vi.fn(() => ({ ok: true })),
}));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/user/repositories/userAdminRepository", () => ({
  listUsers: vi.fn(),
  getUserDetail: vi.fn(),
  listAssignments: vi.fn(),
  listActiveCampuses: vi.fn(),
  listActiveOrganizations: vi.fn(),
  listActiveDepartments: vi.fn(),
  insertUser: vi.fn(),
  updateProfile: vi.fn(),
  setStatus: vi.fn(),
  insertAssignment: vi.fn(),
  getAssignment: vi.fn(),
  deleteAssignment: vi.fn(),
  countActiveSuperAdminAssignments: vi.fn(),
}));
vi.mock("@/features/role/repositories/roleRepository", () => ({
  getRole: vi.fn(),
  listRoles: vi.fn(),
  findRolePermissions: vi.fn(),
}));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ revokeAllForUser: vi.fn(async () => 2) }));
vi.mock("@/features/auth/services/mfaService", () => ({ mfaService: { reset: vi.fn() } }));
vi.mock("@/features/auth/services/passwordService", () => ({ passwordService: { issueAdminLink: vi.fn() } }));

const { mfaService } = await import("@/features/auth/services/mfaService");
const { passwordService } = await import("@/features/auth/services/passwordService");
const users = await import("@/features/user/repositories/userAdminRepository");
const roles = await import("@/features/role/repositories/roleRepository");
const sessions = await import("@/features/auth/repositories/sessionRepository");
const { auditService } = await import("@/services/auditService");
const { userService } = await import("@/features/user/services/userService");

const ALL = ["USER.VIEW", "USER.ADD", "USER.EDIT", "ROLE.VIEW", "ROLE.ADD", "ROLE.EDIT", "SESSION.REVOKE"];
const admin = makeActor({ id: 1, permissions: ALL });
const userManager = makeActor({ id: 2, permissions: ["USER.VIEW", "USER.ADD", "USER.EDIT"] });

const newUser = {
  username: "nurse.anu",
  displayName: "Anu Thomas",
  email: "",
  temporaryPassword: "Welcome2026",
};

beforeEach(() => {
  users.insertUser.mockResolvedValue(21);
  users.getUserDetail.mockResolvedValue({ id: 21, username: "nurse.anu", status: "ACTIVE", display_name: "Anu", email: null });
  users.listActiveCampuses.mockResolvedValue([{ id: 1, code: "TMC", name: "TMC" }]);
  users.listActiveOrganizations.mockResolvedValue([
    { id: 1, code: "TMH", name: "Travancore Medicity Hospital" },
    { id: 2, code: "TDC", name: "Travancore Dental College" },
  ]);
  users.listActiveDepartments.mockResolvedValue([{ id: 7, code: "NURS", name: "Nursing", organization_id: 1, organization_name: "Travancore Medicity Hospital" }]);
  users.listAssignments.mockResolvedValue([]);
  users.countActiveSuperAdminAssignments.mockResolvedValue(1);
  roles.getRole.mockResolvedValue({ id: 3, code: "VIEWER", is_active: 1 });
  roles.findRolePermissions.mockResolvedValue([{ code: "USER.VIEW" }]);
});

describe("userService.create", () => {
  it("stores only the password hash and audits in the same transaction", async () => {
    await expect(userService.create(userManager, newUser)).resolves.toEqual({ id: 21 });
    const [row, conn] = users.insertUser.mock.calls[0];
    expect(conn).toBe(TX);
    expect(row.passwordHash).toBe("$argon2id$hashed");
    expect(row.email).toBeNull();
    const [entry] = auditService.record.mock.calls[0];
    expect(entry).toMatchObject({ eventType: "CREATE", entityId: 21 });
    expect(JSON.stringify(entry)).not.toMatch(/Welcome2026|argon2/);
  });

  it("creates an active account that must change its password and has no extra MFA by default", async () => {
    await userService.create(userManager, newUser);
    const [row] = users.insertUser.mock.calls[0];
    expect(row).toMatchObject({ status: "ACTIVE", mustChangePassword: true, mfaRequired: false });
    expect(passwordService.issueAdminLink).not.toHaveBeenCalled();
  });

  it("honours the sign-in and security options and audits them", async () => {
    await userService.create(userManager, { ...newUser, allowSignIn: false, forcePasswordChange: false, requireMfa: true });
    const [row] = users.insertUser.mock.calls[0];
    expect(row).toMatchObject({ status: "DISABLED", mustChangePassword: false, mfaRequired: true });
    const [entry] = auditService.record.mock.calls[0];
    expect(entry.newValues).toMatchObject({ status: "DISABLED", mustChangePassword: false, mfaRequired: true });
  });

  it("emails a set-password link after creating the user", async () => {
    passwordService.issueAdminLink.mockResolvedValue({ link: "x", emailed: true });
    const result = await userService.create(userManager, { ...newUser, email: "a@b.in", sendSetPasswordLink: true });
    expect(passwordService.issueAdminLink).toHaveBeenCalledWith(userManager, 21, { sendEmail: true });
    expect(result).toEqual({ id: 21, linkEmailed: true });
  });

  it("keeps the new user when the email cannot be sent and reports it", async () => {
    passwordService.issueAdminLink.mockRejectedValue(new Error("SMTP down"));
    const result = await userService.create(userManager, { ...newUser, email: "a@b.in", sendSetPasswordLink: true });
    expect(result).toEqual({ id: 21, linkEmailed: false, linkError: "SMTP down" });
  });

  it("refuses a set-password link without an email or for a disabled account", async () => {
    await expect(userService.create(userManager, { ...newUser, sendSetPasswordLink: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      userService.create(userManager, { ...newUser, email: "a@b.in", sendSetPasswordLink: true, allowSignIn: false }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("needs USER.ADD", async () => {
    await expect(userService.create(makeActor({ permissions: ["USER.VIEW"] }), newUser)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("enforces the password policy on the temporary password", async () => {
    await expect(userService.create(userManager, { ...newUser, temporaryPassword: "short" })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("an initial role needs ROLE.EDIT as well", async () => {
    await expect(userService.create(userManager, { ...newUser, assignments: [{ roleId: 3, campusId: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects an assignment that lacks a campus", async () => {
    await expect(userService.create(admin, { ...newUser, assignments: [{ roleId: 3 }] })).rejects.toMatchObject({ name: "ZodError" });
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("refuses an inactive role (is_active = 0)", async () => {
    roles.getRole.mockResolvedValue({ id: 3, code: "VIEWER", is_active: 0 });
    await expect(userService.create(admin, { ...newUser, assignments: [{ roleId: 3, campusId: 1 }] })).rejects.toMatchObject({
      message: "Choose an active role.",
    });
  });

  it("creates the user and the assignment together", async () => {
    await userService.create(admin, { ...newUser, assignments: [{ roleId: 3, campusId: 1 }] });
    expect(users.insertAssignment).toHaveBeenCalledWith({ userId: 21, roleId: 3, campusId: 1, assignedBy: 1 }, TX);
    expect(auditService.record.mock.calls.map(([e]) => e.eventType)).toEqual(["CREATE", "PERMISSION_CHANGE"]);
  });

  it("grants several roles in the same transaction and ignores duplicates", async () => {
    roles.getRole.mockImplementation(async (id) => ({ id, code: `R${id}`, is_active: 1 }));
    await userService.create(admin, {
      ...newUser,
      assignments: [
        { roleId: 3, campusId: 1 },
        { roleId: 4, campusId: 1 },
        { roleId: 3, campusId: 1 },
      ],
    });
    expect(users.insertAssignment).toHaveBeenCalledTimes(2);
    expect(auditService.record.mock.calls.map(([e]) => e.eventType)).toEqual(["CREATE", "PERMISSION_CHANGE", "PERMISSION_CHANGE"]);
  });

  it("turns a duplicate username into a 409", async () => {
    users.insertUser.mockRejectedValue({ code: "ER_DUP_ENTRY" });
    await expect(userService.create(userManager, newUser)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("userService.assignmentOptions", () => {
  it("lists only active roles", async () => {
    roles.listRoles.mockResolvedValue([
      { id: 1, code: "ADMIN", name: "Administrator", description: "Runs everything", is_active: 1 },
      { id: 2, code: "OLD", name: "Old role", is_active: 0 },
    ]);
    const options = await userService.assignmentOptions(admin);
    expect(options.roles).toEqual([{ id: 1, code: "ADMIN", name: "Administrator", description: "Runs everything" }]);
    expect(Array.isArray(options.mfaRoleCodes)).toBe(true);
    expect(options.canManageRoles).toBe(true);
  });
});

describe("userService.setStatus", () => {
  it("cannot change your own status", async () => {
    await expect(userService.setStatus(admin, admin.id, "DISABLED")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("disabling revokes every session and audits a DEACTIVATE", async () => {
    await userService.setStatus(admin, 21, "DISABLED");
    expect(users.setStatus).toHaveBeenCalledWith(21, "DISABLED", admin.id, TX);
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith(21, "ADMIN", null, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "DEACTIVATE", newValues: { status: "DISABLED" } });
  });

  it("refuses to disable the last active Super Administrator", async () => {
    users.listAssignments.mockResolvedValue([{ role_code: "SUPER_ADMIN" }]);
    users.countActiveSuperAdminAssignments.mockResolvedValue(0);
    await expect(userService.setStatus(admin, 21, "LOCKED")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(users.setStatus).not.toHaveBeenCalled();
  });

  it("throws USER_NOT_FOUND for a missing user", async () => {
    users.getUserDetail.mockResolvedValue(null);
    await expect(userService.setStatus(admin, 99, "DISABLED")).rejects.toMatchObject({ code: "USER_NOT_FOUND", status: 404 });
  });
});

describe("userService.assignRole", () => {
  it("checks ROLE.EDIT at the target campus, not the active one", async () => {
    const actor = makeActor({ id: 1, permissions: ALL, elsewhere: [] });
    await expect(userService.assignRole(actor, 21, { roleId: 3, campusId: 2 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("grant ceiling: cannot assign a role holding permissions the actor lacks", async () => {
    roles.findRolePermissions.mockResolvedValue([{ code: "BIS.FETCH.MANAGE" }]);
    await expect(userService.assignRole(admin, 21, { roleId: 3, campusId: 1 })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringMatching(/do not hold/),
    });
  });
});

describe("userService.removeAssignment", () => {
  it("refuses to remove the last Super Administrator assignment", async () => {
    users.getAssignment.mockResolvedValue({ id: 5, user_id: 1, role_id: 1, campus_id: 1, role_code: "SUPER_ADMIN" });
    users.countActiveSuperAdminAssignments.mockResolvedValue(0);
    await expect(userService.removeAssignment(admin, 5)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(users.deleteAssignment).not.toHaveBeenCalled();
  });

  it("can still remove an assignment of an inactive role", async () => {
    users.getAssignment.mockResolvedValue({ id: 6, user_id: 21, role_id: 3, campus_id: 1, role_code: "VIEWER", campus_code: "TMC" });
    roles.getRole.mockResolvedValue({ id: 3, code: "VIEWER", is_active: 0 });
    await userService.removeAssignment(admin, 6);
    expect(users.deleteAssignment).toHaveBeenCalledWith(6, TX);
  });
});

describe("userService.resetMfa", () => {
  it("forgets the second factor, ends every session and audits - all in one transaction", async () => {
    await userService.resetMfa(admin, 21);
    expect(mfaService.reset).toHaveBeenCalledWith(21, TX);
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith(21, "ADMIN", null, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "MFA_RESET", entityId: 21 }), TX);
  });

  it("needs USER.EDIT", async () => {
    const viewer = makeActor({ id: 3, permissions: ["USER.VIEW"] });
    await expect(userService.resetMfa(viewer, 21)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mfaService.reset).not.toHaveBeenCalled();
  });

  it("is not allowed on your own account", async () => {
    await expect(userService.resetMfa(admin, 1)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(mfaService.reset).not.toHaveBeenCalled();
  });
});

describe("Add and Edit are separate rights", () => {
  const adder = makeActor({ id: 3, permissions: ["USER.VIEW", "USER.ADD"] });
  const editor = makeActor({ id: 4, permissions: ["USER.VIEW", "USER.EDIT"] });

  it("USER.ADD alone can create a user but not edit one", async () => {
    await expect(userService.create(adder, newUser)).resolves.toEqual({ id: 21 });
    await expect(userService.update(adder, 21, { displayName: "Anu T", email: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("USER.EDIT alone can edit a user but not create one", async () => {
    await expect(userService.create(editor, newUser)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("the old USER.MANAGE code no longer grants anything", async () => {
    const legacy = makeActor({ id: 5, permissions: ["USER.VIEW", "USER.MANAGE"] });
    await expect(userService.create(legacy, newUser)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("userService — mobile number and OTP sign-in", () => {
  const withMobile = { ...newUser, mobile: "+91 98765-43210" };

  it("stores the tidied number and the OTP switch when creating", async () => {
    await userService.create(userManager, { ...withMobile, allowOtp: true });
    const [row] = users.insertUser.mock.calls[0];
    expect(row).toMatchObject({ mobile: "9876543210", otpEnabled: true });
  });

  it("OTP is off by default", async () => {
    await userService.create(userManager, newUser);
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ otpEnabled: false });
  });

  it("refuses to allow OTP without a mobile number, and writes nothing", async () => {
    await expect(userService.create(userManager, { ...newUser, allowOtp: true })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      fieldErrors: { mobile: [expect.any(String)] },
    });
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  it("audits the number masked, never in full", async () => {
    await userService.create(userManager, { ...withMobile, allowOtp: true });
    const [entry] = auditService.record.mock.calls[0];
    expect(entry.newValues).toMatchObject({ otpEnabled: true, mobile: "••••••3210" });
    expect(JSON.stringify(entry)).not.toContain("9876543210");
  });

  describe("update", () => {
    const stored = { id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: "9876543210", otp_enabled: 0, status: "ACTIVE" };
    const profile = { displayName: "Anu", email: "" };
    beforeEach(() => users.getUserDetail.mockResolvedValue(stored));

    it("switches OTP on for a user who already has a number", async () => {
      await userService.update(userManager, 21, { ...profile, allowOtp: true });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ otpEnabled: true, mobile: undefined });
      const [entry] = auditService.record.mock.calls[0];
      expect(entry.oldValues).toMatchObject({ otpEnabled: false });
      expect(entry.newValues).toMatchObject({ otpEnabled: true });
      expect(JSON.stringify(entry)).not.toContain("9876543210");
    });

    it("leaves the number and the switch alone when they are not sent", async () => {
      await userService.update(userManager, 21, profile);
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ mobile: undefined, otpEnabled: undefined });
    });

    it("refuses to clear the number while OTP stays on", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, otp_enabled: 1 });
      await expect(userService.update(userManager, 21, { ...profile, mobile: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      expect(users.updateProfile).not.toHaveBeenCalled();
    });

    it("lets the number be cleared in the same save that switches OTP off", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, otp_enabled: 1 });
      await userService.update(userManager, 21, { ...profile, mobile: "", allowOtp: false });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ mobile: null, otpEnabled: false });
    });

    it("refuses to switch OTP on for a user with no number", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, mobile: null });
      await expect(userService.update(userManager, 21, { ...profile, allowOtp: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    });

    it("needs USER.EDIT", async () => {
      await expect(userService.update(makeActor({ permissions: ["USER.VIEW", "USER.ADD"] }), 21, { ...profile, allowOtp: true })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    });
  });
});

describe("userService.assignRole — data scopes", () => {
  const base = { roleId: 3, campusId: 1 };

  it("assigns for the whole campus by default (what every assignment was before scopes)", async () => {
    await userService.assignRole(admin, 21, base);
    expect(users.insertAssignment.mock.calls[0][0]).toMatchObject({ userId: 21, roleId: 3, campusId: 1, scopeType: "CAMPUS", scopeId: null });
  });

  it("assigns for one organization and says so in the audit row", async () => {
    await userService.assignRole(admin, 21, { ...base, scopeType: "ORGANIZATION", scopeId: 2 });
    expect(users.insertAssignment.mock.calls[0][0]).toMatchObject({ scopeType: "ORGANIZATION", scopeId: 2 });
    const [entry] = auditService.record.mock.calls[0];
    expect(entry).toMatchObject({ eventType: "PERMISSION_CHANGE" });
    expect(entry.summary).toContain("organization TDC");
    expect(entry.newValues).toMatchObject({ scopeType: "ORGANIZATION", scopeId: 2 });
  });

  it("assigns for one department and for own records", async () => {
    await userService.assignRole(admin, 21, { ...base, scopeType: "DEPARTMENT", scopeId: 7 });
    expect(users.insertAssignment.mock.calls[0][0]).toMatchObject({ scopeType: "DEPARTMENT", scopeId: 7 });
    await userService.assignRole(admin, 21, { ...base, scopeType: "SELF" });
    expect(users.insertAssignment.mock.calls[1][0]).toMatchObject({ scopeType: "SELF", scopeId: null });
  });

  it("refuses an organization or department that does not exist, is inactive or is not on the campus", async () => {
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "ORGANIZATION", scopeId: 99 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "DEPARTMENT", scopeId: 99 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(users.insertAssignment).not.toHaveBeenCalled();
  });

  it("needs the organization / department id, and refuses one for the other scopes", async () => {
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "ORGANIZATION" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "SELF", scopeId: 2 })).rejects.toMatchObject({ name: "ZodError" });
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "CAMPUS", scopeId: 2 })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("the Super Administrator role is always whole-campus", async () => {
    roles.getRole.mockResolvedValue({ id: 1, code: "SUPER_ADMIN", is_active: 1 });
    await expect(userService.assignRole(admin, 21, { roleId: 1, campusId: 1, scopeType: "ORGANIZATION", scopeId: 2 })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: expect.stringMatching(/whole campus/),
    });
    expect(users.insertAssignment).not.toHaveBeenCalled();
  });

  it("a ROLE.EDIT held only for part of the campus cannot assign anything", async () => {
    const scopedOnly = makeActor({ id: 4, permissions: ["USER.VIEW"], scoped: { "ROLE.EDIT": { organizationIds: [1] } } });
    await expect(userService.assignRole(scopedOnly, 21, { ...base, scopeType: "ORGANIZATION", scopeId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(users.insertAssignment).not.toHaveBeenCalled();
  });

  it("turns a duplicate (same role, same scope) into a 409", async () => {
    users.insertAssignment.mockRejectedValue({ code: "ER_DUP_ENTRY" });
    await expect(userService.assignRole(admin, 21, { ...base, scopeType: "ORGANIZATION", scopeId: 2 })).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("userService — scopes on removal and in the options", () => {
  it("removing a scoped Super Administrator assignment is not blocked by the last-admin guard", async () => {
    users.getAssignment.mockResolvedValue({ id: 6, user_id: 3, role_id: 1, campus_id: 1, role_code: "SUPER_ADMIN", scope_type: "ORGANIZATION", scope_id: 2 });
    users.countActiveSuperAdminAssignments.mockResolvedValue(0);
    await expect(userService.removeAssignment(admin, 6)).resolves.not.toThrow();
    expect(users.deleteAssignment).toHaveBeenCalledWith(6, TX);
  });

  it("the audit row of a removal keeps the scope", async () => {
    users.getAssignment.mockResolvedValue({ id: 8, user_id: 3, role_id: 3, campus_id: 1, role_code: "VIEWER", campus_code: "TMC", scope_type: "DEPARTMENT", scope_id: 7 });
    await userService.removeAssignment(admin, 8);
    expect(auditService.record.mock.calls[0][0].oldValues).toMatchObject({ scopeType: "DEPARTMENT", scopeId: 7 });
  });

  it("assignmentOptions lists the organizations and departments of each campus", async () => {
    roles.listRoles.mockResolvedValue([]);
    const options = await userService.assignmentOptions(admin);
    expect(options.organizations.map((o) => o.code)).toEqual(["TMH", "TDC"]);
    expect(options.organizations.every((o) => o.campus_id === 1)).toBe(true);
    expect(options.departments.map((d) => d.code)).toEqual(["NURS"]);
  });
});

describe("userService — Allow sensitive-data access", () => {
  const adminRole = makeActor({ id: 1, permissions: ALL, campusWideRoleCodes: ["ADMIN"] });
  const profile = { displayName: "Anu", email: "" };
  const stored = { id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: null, otp_enabled: 0, sensitive_access: 0, status: "ACTIVE" };
  const sensitiveAudit = () => auditService.record.mock.calls.map(([entry]) => entry).find((entry) => /Sensitive-data access/.test(entry.summary ?? ""));

  it("is off by default when creating a user", async () => {
    await userService.create(userManager, newUser);
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ sensitiveAccess: false });
  });

  it("an Administrator can create a user with it on, and the audit row records the switch", async () => {
    await userService.create(adminRole, { ...newUser, allowSensitive: true });
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ sensitiveAccess: true });
    expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ sensitiveAccess: true });
  });

  it("anyone without the Super Administrator / Administrator role is refused, and nothing is written", async () => {
    await expect(userService.create(userManager, { ...newUser, allowSensitive: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(users.insertUser).not.toHaveBeenCalled();
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "PERMISSION_DENIED", summary: "Denied change of sensitive-data access" });
  });

  describe("update", () => {
    beforeEach(() => users.getUserDetail.mockResolvedValue(stored));

    it("an Administrator switches it on: saved, and a separate PERMISSION_CHANGE row says so", async () => {
      await userService.update(adminRole, 21, { ...profile, allowSensitive: true });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ sensitiveAccess: true });
      expect(sensitiveAudit()).toMatchObject({
        eventType: "PERMISSION_CHANGE",
        summary: "Sensitive-data access switched on for nurse.anu",
        oldValues: { sensitiveAccess: false },
        newValues: { sensitiveAccess: true },
      });
    });

    it("switching it off is audited the same way", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, sensitive_access: 1 });
      await userService.update(adminRole, 21, { ...profile, allowSensitive: false });
      expect(sensitiveAudit()).toMatchObject({ summary: "Sensitive-data access switched off for nurse.anu", newValues: { sensitiveAccess: false } });
    });

    it("a user manager who is not an administrator cannot change it", async () => {
      await expect(userService.update(userManager, 21, { ...profile, allowSensitive: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(users.updateProfile).not.toHaveBeenCalled();
    });

    it("a user manager can still save other changes: the switch is left alone when it is not sent or not changed", async () => {
      await userService.update(userManager, 21, profile);
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ sensitiveAccess: undefined });
      await userService.update(userManager, 21, { ...profile, allowSensitive: false }); // same as stored: no change
      expect(sensitiveAudit()).toBeUndefined();
    });
  });

  it("assignmentOptions says whether the actor may offer the switch", async () => {
    roles.listRoles.mockResolvedValue([]);
    expect((await userService.assignmentOptions(adminRole)).canGrantSensitive).toBe(true);
    expect((await userService.assignmentOptions(userManager)).canGrantSensitive).toBe(false);
  });
});

describe("userService — Disable two-factor authentication", () => {
  const adminRole = makeActor({ id: 1, permissions: ALL, campusWideRoleCodes: ["ADMIN"] });
  const profile = { displayName: "Anu", email: "" };
  const stored = { id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: null, otp_enabled: 0, mfa_disabled: 0, status: "ACTIVE" };
  const mfaAudit = () => auditService.record.mock.calls.map(([entry]) => entry).find((entry) => /Two-factor authentication (switched|back)/.test(entry.summary ?? ""));

  it("is off by default when creating a user", async () => {
    await userService.create(userManager, newUser);
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ mfaDisabled: false });
  });

  it("an Administrator can create a user with it on: stored, and audited on the user row and in its own PERMISSION_CHANGE row", async () => {
    await userService.create(adminRole, { ...newUser, disableMfa: true });
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ mfaDisabled: true });
    expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ mfaDisabled: true });
    expect(mfaAudit()).toMatchObject({ eventType: "PERMISSION_CHANGE", summary: "Two-factor authentication switched off for nurse.anu", newValues: { mfaDisabled: true } });
  });

  it("\"require\" and \"disable\" cannot both be stored: disabled wins", async () => {
    await userService.create(adminRole, { ...newUser, requireMfa: true, disableMfa: true });
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ mfaRequired: false, mfaDisabled: true });
  });

  it("anyone without the Super Administrator / Administrator role is refused, and nothing is written", async () => {
    await expect(userService.create(userManager, { ...newUser, disableMfa: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(users.insertUser).not.toHaveBeenCalled();
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "PERMISSION_DENIED", summary: "Denied change of the disable-two-factor switch" });
  });

  describe("update", () => {
    beforeEach(() => users.getUserDetail.mockResolvedValue(stored));

    it("an Administrator switches it off: saved, and a separate PERMISSION_CHANGE row says so", async () => {
      await userService.update(adminRole, 21, { ...profile, disableMfa: true });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ mfaDisabled: true });
      expect(mfaAudit()).toMatchObject({
        eventType: "PERMISSION_CHANGE",
        summary: "Two-factor authentication switched off for nurse.anu",
        oldValues: { mfaDisabled: false },
        newValues: { mfaDisabled: true },
      });
    });

    it("switching it back on is audited the same way", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, mfa_disabled: 1 });
      await userService.update(adminRole, 21, { ...profile, disableMfa: false });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ mfaDisabled: false });
      expect(mfaAudit()).toMatchObject({ summary: "Two-factor authentication switched back on for nurse.anu", newValues: { mfaDisabled: false } });
    });

    it("a user manager who is not an administrator cannot change it", async () => {
      await expect(userService.update(userManager, 21, { ...profile, disableMfa: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(users.updateProfile).not.toHaveBeenCalled();
    });

    it("nobody can change the switch of their own account", async () => {
      users.getUserDetail.mockResolvedValue({ ...stored, id: 1 });
      await expect(userService.update(adminRole, 1, { ...profile, disableMfa: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      expect(users.updateProfile).not.toHaveBeenCalled();
    });

    it("a user manager can still save other changes: the switch is left alone when it is not sent or not changed", async () => {
      await userService.update(userManager, 21, profile);
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ mfaDisabled: undefined });
      await userService.update(userManager, 21, { ...profile, disableMfa: false }); // same as stored: no change
      expect(mfaAudit()).toBeUndefined();
    });
  });

  it("assignmentOptions says whether the actor may offer the switch", async () => {
    roles.listRoles.mockResolvedValue([]);
    expect((await userService.assignmentOptions(adminRole)).canManageMfaSwitch).toBe(true);
    expect((await userService.assignmentOptions(userManager)).canManageMfaSwitch).toBe(false);
  });
});

describe("userService — gender", () => {
  const stored = { id: 21, username: "nurse.anu", display_name: "Anu", email: null, mobile: null, otp_enabled: 0, gender: "MALE", status: "ACTIVE" };
  const profile = { displayName: "Anu", email: "" };

  it("stores the gender when creating, and audits it", async () => {
    await userService.create(userManager, { ...newUser, gender: "FEMALE" });
    expect(users.insertUser.mock.calls[0][0]).toMatchObject({ gender: "FEMALE" });
    expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ gender: "FEMALE" });
  });

  it("leaves it unset when creating with an empty value (stored as null)", async () => {
    await userService.create(userManager, { ...newUser, gender: "" });
    expect(users.insertUser.mock.calls[0][0].gender ?? null).toBeNull();
  });

  it("refuses a value that is not MALE or FEMALE and writes nothing", async () => {
    await expect(userService.create(userManager, { ...newUser, gender: "OTHER" })).rejects.toBeTruthy();
    expect(users.insertUser).not.toHaveBeenCalled();
  });

  describe("update", () => {
    beforeEach(() => users.getUserDetail.mockResolvedValue(stored));

    it("changes it and audits the old and new value", async () => {
      await userService.update(userManager, 21, { ...profile, gender: "FEMALE" });
      expect(users.updateProfile.mock.calls[0][1]).toMatchObject({ gender: "FEMALE" });
      const [entry] = auditService.record.mock.calls[0];
      expect(entry.oldValues).toMatchObject({ gender: "MALE" });
      expect(entry.newValues).toMatchObject({ gender: "FEMALE" });
    });

    it("clears it with an empty value", async () => {
      await userService.update(userManager, 21, { ...profile, gender: "" });
      expect(users.updateProfile.mock.calls[0][1].gender).toBeNull();
      expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ gender: null });
    });

    it("leaves it alone when not sent", async () => {
      await userService.update(userManager, 21, profile);
      expect(users.updateProfile.mock.calls[0][1].gender).toBeUndefined();
      expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ gender: "MALE" });
    });
  });
});
