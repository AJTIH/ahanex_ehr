import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.8" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/review/repositories/reviewRepository", () => ({
  listRows: vi.fn(),
  countRows: vi.fn(),
  summary: vi.fn(),
  listRoleOptions: vi.fn(),
}));

const repo = await import("@/features/review/repositories/reviewRepository");
const { auditService } = await import("@/services/auditService");
const { reviewService } = await import("@/features/review/services/reviewService");

const reviewer = makeActor({ id: 1, permissions: ["REVIEW.VIEW"] });

const ROW = {
  user_id: 8,
  username: "nurse.anu",
  display_name: "Anu Thomas",
  status: "ACTIVE",
  last_login_at: new Date("2026-10-26T04:00:00Z"),
  is_locked: 0,
  mfa_required: 1,
  otp_enabled: 1,
  sensitive_access: 0,
  assignment_id: 40,
  role_code: "VIEWER",
  role_name: "Viewer",
  role_active: 1,
  scope_type: "ORGANIZATION",
  scope_id: 2,
  campus_name: "Travancore Medicity Campus",
  scope_name: "Travancore Dental College",
  // a column that must never reach the screen
  password_hash: "$argon2id$secret",
  mobile: "9876543210",
};

beforeEach(() => {
  repo.listRows.mockResolvedValue([ROW]);
  repo.countRows.mockResolvedValue(1);
  repo.listRoleOptions.mockResolvedValue([{ code: "VIEWER", name: "Viewer" }]);
  repo.summary.mockResolvedValue({ users: "5", active: "4", locked: "1", disabled: "0", never_signed_in: "2", no_role: "1", super_admins: "1", otp_on: "1", sensitive_on: "0" });
});

describe("reviewService.list", () => {
  it("needs REVIEW.VIEW and reads nothing without it", async () => {
    await expect(reviewService.list(makeActor({ permissions: ["USER.VIEW", "ROLE.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listRows).not.toHaveBeenCalled();
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ summary: "Denied REVIEW.VIEW" });
  });

  it("a right held only for one organization does not open the review", async () => {
    await expect(reviewService.list(makeActor({ scoped: { "REVIEW.VIEW": { organizationIds: [1] } } }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("passes the filters as data and pages 50 at a time", async () => {
    await reviewService.list(reviewer, { role: "VIEWER", status: "LOCKED", q: " anu ", page: "2" });
    expect(repo.listRows).toHaveBeenCalledWith({ role: "VIEWER", status: "LOCKED", q: "anu" }, { limit: 50, offset: 50 });
    expect(repo.countRows).toHaveBeenCalledWith({ role: "VIEWER", status: "LOCKED", q: "anu" });
  });

  it("accepts the special 'NONE' role filter (users with no role) and drops an invalid filter instead of failing", async () => {
    await reviewService.list(reviewer, { role: "NONE", status: "BANNED" });
    expect(repo.listRows.mock.calls[0][0]).toMatchObject({ role: "NONE", status: undefined });
    await reviewService.list(reviewer, { role: "x; DROP TABLE users" });
    expect(repo.listRows.mock.calls[1][0].role).toBeUndefined();
  });

  it("returns the headline numbers as numbers, over every user", async () => {
    const { summary } = await reviewService.list(reviewer);
    expect(summary).toEqual({ users: 5, active: 4, locked: 1, disabled: 0, neverSignedIn: 2, noRole: 1, superAdmins: 1, otpOn: 1, sensitiveOn: 0 });
  });

  it("returns each assignment with its scope, and never a password hash or a mobile number", async () => {
    const result = await reviewService.list(reviewer);
    expect(result.items[0]).toEqual({
      userId: 8,
      username: "nurse.anu",
      displayName: "Anu Thomas",
      status: "ACTIVE",
      isLocked: false,
      lastLoginAt: ROW.last_login_at,
      requiresMfa: true,
      mfaOff: false,
      otpOn: true,
      sensitiveOn: false,
      assignmentId: 40,
      roleCode: "VIEWER",
      roleName: "Viewer",
      roleActive: true,
      scopeType: "ORGANIZATION",
      scopeName: "Travancore Dental College",
      campusName: "Travancore Medicity Campus",
    });
    expect(JSON.stringify(result)).not.toMatch(/argon2|secret|9876543210|password/);
  });

  it("a user with no role comes back with empty role fields", async () => {
    repo.listRows.mockResolvedValue([{ ...ROW, assignment_id: null, role_code: null, role_name: null, role_active: null, scope_type: null, scope_name: null, campus_name: null }]);
    const [row] = (await reviewService.list(reviewer)).items;
    expect(row).toMatchObject({ assignmentId: null, roleCode: null, roleName: null, roleActive: null, scopeType: null });
  });

  it("returns the role options for the filter and echoes the filters", async () => {
    const result = await reviewService.list(reviewer, { role: "VIEWER" });
    expect(result.roleOptions).toEqual([{ code: "VIEWER", name: "Viewer" }]);
    expect(result.filters).toEqual({ role: "VIEWER", status: "", q: "" });
  });
});
