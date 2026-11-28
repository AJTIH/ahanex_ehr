import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/attendance/repositories/attendanceRuleRepository", () => ({
  listRows: vi.fn(),
  countRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  findByCode: vi.fn(),
  findActiveForScope: vi.fn(),
  organizationInCampus: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/attendance/repositories/attendanceRuleRepository");
const { auditService } = await import("@/services/auditService");
const { attendanceRuleService } = await import("@/features/attendance/services/attendanceRuleService");

const TOKEN = "2026-11-25T10:00:00.000Z";
const stored = (over = {}) => ({ id: 9, campusId: 1, code: "WARD", name: "Ward staff", organizationId: 3, organizationName: "Hospital", ...DEFAULT_RULE_VALUES, isActive: true, updatedToken: TOKEN, ...over });
const input = (over = {}) => ({ code: "ward", name: "Ward staff", organizationId: 3, ...DEFAULT_RULE_VALUES, isActive: true, ...over });
const update = (over = {}) => {
  const { code, ...rest } = input();
  return { ...rest, expectedUpdatedAt: TOKEN, ...over };
};
const admin = () => makeActor({ id: 10, permissions: ["HR.ATTENDRULE.VIEW", "HR.ATTENDRULE.ADD", "HR.ATTENDRULE.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([stored()]);
  repo.countRows.mockResolvedValue(1);
  repo.getRow.mockResolvedValue(stored());
  repo.getRowForUpdate.mockResolvedValue(stored());
  repo.findByCode.mockResolvedValue(null);
  repo.findActiveForScope.mockResolvedValue(null);
  repo.organizationInCampus.mockResolvedValue(true);
  repo.insertRow.mockResolvedValue(21);
});

authorizationCases({ name: "attendanceRuleService.list", right: "HR.ATTENDRULE.VIEW", call: (actor) => attendanceRuleService.list(actor), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "attendanceRuleService.get", right: "HR.ATTENDRULE.VIEW", call: (actor) => attendanceRuleService.get(actor, 9), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "attendanceRuleService.create", right: "HR.ATTENDRULE.ADD", call: (actor) => attendanceRuleService.create(actor, input()), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({ name: "attendanceRuleService.update", right: "HR.ATTENDRULE.EDIT", call: (actor) => attendanceRuleService.update(actor, 9, update({ name: "Renamed" })), untouched: () => expect(repo.getRowForUpdate).not.toHaveBeenCalled() });

describe("attendanceRuleService.list and get", () => {
  it("pages the rules for the actor's campus, bounded", async () => {
    const result = await attendanceRuleService.list(admin(), { page: 2, pageSize: 25 });
    expect(repo.listRows).toHaveBeenCalledWith(1, { limit: 25, offset: 25 });
    expect(result).toMatchObject({ total: 1, page: 2, pageSize: 25 });
    await expect(attendanceRuleService.list(admin(), { pageSize: 500 })).rejects.toBeTruthy();
  });

  it("get answers not found for a missing rule and for a rule of another campus", async () => {
    repo.getRow.mockResolvedValue(null);
    await expect(attendanceRuleService.get(admin(), 404)).rejects.toMatchObject({ code: "ATTENDANCE_RULE_NOT_FOUND", status: 404 });
    repo.getRow.mockResolvedValue(stored({ campusId: 2 }));
    await expect(attendanceRuleService.get(admin(), 9)).rejects.toMatchObject({ code: "ATTENDANCE_RULE_NOT_FOUND" });
  });
});

describe("attendanceRuleService.create", () => {
  it("creates the rule and writes one audit row in the same transaction", async () => {
    const result = await attendanceRuleService.create(admin(), input());
    expect(result).toEqual({ id: 21, code: "WARD", name: "Ward staff" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ campusId: 1, code: "WARD", organizationId: 3, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({ eventType: "ATTENDANCE_RULE_CREATED", entityType: "attendance_rules", entityId: 21, actorUserId: 10 });
  });

  it("refuses a duplicate code", async () => {
    repo.findByCode.mockResolvedValue(5);
    await expect(attendanceRuleService.create(admin(), input())).rejects.toMatchObject({ code: "CONFLICT", message: "A rule with this code already exists." });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("refuses a second active rule for the same organization, and a second active default", async () => {
    repo.findActiveForScope.mockResolvedValue(stored());
    await expect(attendanceRuleService.create(admin(), input())).rejects.toMatchObject({ code: "CONFLICT", message: "An active rule already exists for this organization." });
    await expect(attendanceRuleService.create(admin(), input({ organizationId: null }))).rejects.toMatchObject({ message: "An active default rule already exists." });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("an inactive rule does not need a free scope", async () => {
    repo.findActiveForScope.mockResolvedValue(stored());
    await expect(attendanceRuleService.create(admin(), input({ isActive: false }))).resolves.toMatchObject({ id: 21 });
  });

  it("refuses an organization of another campus", async () => {
    repo.organizationInCampus.mockResolvedValue(false);
    await expect(attendanceRuleService.create(admin(), input())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("turns a duplicate-key race into the same conflict, and refuses invalid input before touching the database", async () => {
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(attendanceRuleService.create(admin(), input())).rejects.toMatchObject({ code: "CONFLICT" });
    vi.clearAllMocks();
    await expect(attendanceRuleService.create(admin(), input({ lateGraceDayMinutes: 100, lateGraceMonthMinutes: 90 }))).rejects.toBeTruthy();
    expect(repo.findByCode).not.toHaveBeenCalled();
  });
});

describe("attendanceRuleService.update", () => {
  it("saves a change, writing only the changed fields in the audit row", async () => {
    await attendanceRuleService.update(admin(), 9, update({ lateGraceDayMinutes: 45 }));
    expect(repo.updateRow).toHaveBeenCalledWith(9, expect.objectContaining({ lateGraceDayMinutes: 45 }), 10, TX);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({ eventType: "ATTENDANCE_RULE_UPDATED", oldValues: { lateGraceDayMinutes: 30 }, newValues: { lateGraceDayMinutes: 45 } });
  });

  it("writes nothing and no audit row when nothing changed", async () => {
    await expect(attendanceRuleService.update(admin(), 9, update())).resolves.toEqual({ id: 9, changed: false });
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a stale token is a conflict and nothing is written", async () => {
    await expect(attendanceRuleService.update(admin(), 9, update({ expectedUpdatedAt: "2026-11-25T09:00:00.000Z", name: "Renamed" }))).rejects.toMatchObject({ code: "CONFLICT", message: "This rule was changed by someone else. Reload and try again." });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("answers not found for a missing rule or one of another campus", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(attendanceRuleService.update(admin(), 404, update({ name: "x" }))).rejects.toMatchObject({ code: "ATTENDANCE_RULE_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(stored({ campusId: 2 }));
    await expect(attendanceRuleService.update(admin(), 9, update({ name: "x" }))).rejects.toMatchObject({ code: "ATTENDANCE_RULE_NOT_FOUND" });
  });

  it("the default rule cannot be given an organization, and cannot be switched off", async () => {
    repo.getRowForUpdate.mockResolvedValue(stored({ organizationId: null, organizationName: null, code: "DEFAULT" }));
    await expect(attendanceRuleService.update(admin(), 9, update({ organizationId: 3 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "The default rule applies to every organization and cannot be given one." });
    await expect(attendanceRuleService.update(admin(), 9, update({ organizationId: null, isActive: false }))).rejects.toMatchObject({ message: "The default rule cannot be switched off." });
    expect(repo.updateRow).not.toHaveBeenCalled();
    await expect(attendanceRuleService.update(admin(), 9, update({ organizationId: null, lateGraceDayMinutes: 20 }))).resolves.toMatchObject({ changed: true });
  });

  it("refuses to make a rule active when another active rule holds its organization, leaving the rule itself out of the check", async () => {
    repo.getRowForUpdate.mockResolvedValue(stored({ isActive: false }));
    repo.findActiveForScope.mockResolvedValue(stored({ id: 12 }));
    await expect(attendanceRuleService.update(admin(), 9, update({ isActive: true }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.findActiveForScope).toHaveBeenCalledWith(1, 3, 9, TX);
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("switching a rule off is audited as such and needs no free scope", async () => {
    await attendanceRuleService.update(admin(), 9, update({ isActive: false }));
    expect(repo.findActiveForScope).not.toHaveBeenCalled();
    expect(auditService.record.mock.calls[0][0].summary).toBe("Attendance rule WARD switched off");
  });

  it("an organization of another campus is refused", async () => {
    repo.organizationInCampus.mockResolvedValue(false);
    await expect(attendanceRuleService.update(admin(), 9, update({ organizationId: 99 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("attendanceRuleService.resolveForOrganization", () => {
  it("uses the organization's own active rule when it has one, in the engine's field names", async () => {
    repo.findActiveForScope.mockImplementation(async (_campus, organizationId) => (organizationId === 3 ? stored({ lateGraceDayMinutes: 45 }) : null));
    const rules = await attendanceRuleService.resolveForOrganization(1, 3);
    expect(rules).toMatchObject({ lateGraceDayMinutes: 45, lateGraceMonthMinutes: 90, latePenalty: "HALF_DAY", earlyToleranceMinutes: 0, doubleTapMinutes: 5, ruleCode: "WARD" });
    expect(Object.keys(rules)).not.toContain("updatedToken");
  });

  it("falls back to the active default for an organization without a rule, and for no organization", async () => {
    const dflt = stored({ id: 1, code: "DEFAULT", organizationId: null });
    repo.findActiveForScope.mockImplementation(async (_campus, organizationId) => (organizationId === null ? dflt : null));
    expect((await attendanceRuleService.resolveForOrganization(1, 7)).ruleCode).toBe("DEFAULT");
    expect((await attendanceRuleService.resolveForOrganization(1, null)).ruleCode).toBe("DEFAULT");
    expect((await attendanceRuleService.resolveForOrganization(1, undefined)).ruleCode).toBe("DEFAULT");
  });

  it("throws when there is no active default (the migration seeds one, so this is a broken database)", async () => {
    await expect(attendanceRuleService.resolveForOrganization(1, 3)).rejects.toThrow("no active default");
  });
});
