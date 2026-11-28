import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.4" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
const REPO = ["listForDepartment", "getApprover", "lockDepartment", "lockDepartments", "getDepartmentBrief", "countOverlapping", "countHeadPointersOf", "countPointersTo", "insertApprover", "endApprover", "switchOffApprover", "listPeople", "getUser", "listCampusDepartments"];
vi.mock("@/features/department/repositories/departmentApproverRepository", () => Object.fromEntries(REPO.map((n) => [n, vi.fn()])));

const repo = await import("@/features/department/repositories/departmentApproverRepository");
const { auditService } = await import("@/services/auditService");
const { departmentApproverService, approverState } = await import("@/features/department/services/departmentApproverService");
const { departmentApproverSchema } = await import("@/features/department/validations/department-approver-validation");

// OQ14: Billing (31) and Accounts (30) of organization 3.
const BILLING = { id: 31, organization_id: 3, name: "Billing", is_active: 1, campus_id: 1 };
const ACCOUNTS = { id: 30, organization_id: 3, name: "Accounts", is_active: 1, campus_id: 1 };
const manager = makeActor({ id: 1, permissions: ["DEPARTMENT.VIEW", "DEPARTMENT.EDIT", "USER.VIEW"] });
const noUsers = makeActor({ id: 2, permissions: ["DEPARTMENT.VIEW", "DEPARTMENT.EDIT"] });
const viewer = makeActor({ id: 3, permissions: ["DEPARTMENT.VIEW"] });
const otherOrgEditor = makeActor({ id: 4, permissions: ["DEPARTMENT.VIEW"], scoped: { "DEPARTMENT.EDIT": { organizationIds: [9] } } });
const person = { kind: "INCHARGE", target: "PERSON", userId: 311, effectiveFrom: "2026-11-01" };
const pointer = { kind: "HEAD", target: "DEPARTMENT", sourceDepartmentId: 30, effectiveFrom: "2026-11-01" };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getDepartmentBrief.mockImplementation(async (id) => ({ 30: ACCOUNTS, 31: BILLING }[id] ?? null));
  repo.lockDepartment.mockResolvedValue(BILLING);
  repo.lockDepartments.mockResolvedValue([ACCOUNTS, BILLING]);
  repo.getUser.mockResolvedValue({ id: 311, display_name: "Bindu", status: "ACTIVE", at_campus: 1 });
  repo.countOverlapping.mockResolvedValue(0);
  repo.countHeadPointersOf.mockResolvedValue(0);
  repo.countPointersTo.mockResolvedValue(0);
  repo.insertApprover.mockResolvedValue(900);
});

describe("department approver validation", () => {
  it("refuses impossible calendar dates (2026-02-31) instead of rolling them over", () => {
    expect(departmentApproverSchema.safeParse({ ...person, effectiveFrom: "2026-02-31" }).success).toBe(false);
    expect(departmentApproverSchema.safeParse({ ...person, effectiveFrom: "2026-02-29" }).success).toBe(false); // not a leap year
    expect(departmentApproverSchema.safeParse({ ...person, effectiveFrom: "2028-02-29" }).success).toBe(true);
    expect(departmentApproverSchema.safeParse({ ...person, effectiveTo: "2026-11-31" }).success).toBe(false);
  });

  it("a person needs the person, a pointer the department; the end date is not before the start", () => {
    expect(departmentApproverSchema.safeParse({ ...person, userId: "" }).success).toBe(false);
    expect(departmentApproverSchema.safeParse({ ...pointer, sourceDepartmentId: "" }).success).toBe(false);
    expect(departmentApproverSchema.safeParse({ ...person, effectiveTo: "2026-10-01" }).success).toBe(false);
    expect(departmentApproverSchema.safeParse({ ...person, effectiveFrom: "nope" }).success).toBe(false);
    expect(departmentApproverSchema.parse({ ...person, sourceDepartmentId: 30 })).toMatchObject({ userId: 311, sourceDepartmentId: null, effectiveTo: null });
  });
});

describe("departmentApproverService.add", () => {
  it("adds a dated incharge (several allowed), audited in the same transaction", async () => {
    const result = await departmentApproverService.add(manager, 31, person);
    expect(result).toEqual({ id: 900 });
    expect(repo.lockDepartment).toHaveBeenCalledWith(31, TX);
    expect(repo.insertApprover).toHaveBeenCalledWith(expect.objectContaining({ departmentId: 31, kind: "INCHARGE", userId: 311, sourceDepartmentId: null, effectiveFrom: "2026-11-01", userIdBy: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DEPARTMENT_APPROVER_ADDED", entityId: 900 }), TX);
  });

  it("Billing's head = the head of Accounts (a pointer); both departments are locked, in id order", async () => {
    await departmentApproverService.add(manager, 31, pointer);
    expect(repo.lockDepartments).toHaveBeenCalledWith([31, 30], TX); // the repository sorts them (30, 31) in its ORDER BY
    expect(repo.lockDepartment).not.toHaveBeenCalled();
    expect(repo.insertApprover).toHaveBeenCalledWith(expect.objectContaining({ kind: "HEAD", userId: null, sourceDepartmentId: 30 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: expect.stringContaining("head of Accounts") }), TX);
  });

  it("refuses a pointer at itself, a chain (the other department's head is a pointer) and a pointer from a department others point at", async () => {
    await expect(departmentApproverService.add(manager, 31, { ...pointer, sourceDepartmentId: 31 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.countHeadPointersOf.mockResolvedValueOnce(1);
    await expect(departmentApproverService.add(manager, 31, pointer)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("one step only") });
    repo.countPointersTo.mockResolvedValueOnce(2);
    await expect(departmentApproverService.add(manager, 31, pointer)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Other departments use the head of Billing") });
    expect(repo.insertApprover).not.toHaveBeenCalled();
  });

  it("one head at a time; the same incharge not twice in an overlapping period", async () => {
    repo.countOverlapping.mockResolvedValueOnce(1);
    await expect(departmentApproverService.add(manager, 31, pointer)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("already has a head") });
    repo.countOverlapping.mockResolvedValueOnce(1);
    await expect(departmentApproverService.add(manager, 31, person)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("already an incharge") });
  });

  it("refuses an inactive person, a person of another campus, and naming a person without the right to view users", async () => {
    repo.getUser.mockResolvedValueOnce({ id: 311, status: "DISABLED", at_campus: 1 });
    await expect(departmentApproverService.add(manager, 31, person)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getUser.mockResolvedValueOnce({ id: 311, status: "ACTIVE", at_campus: 0 });
    await expect(departmentApproverService.add(manager, 31, person)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringContaining("this campus") });
    expect(repo.getUser).toHaveBeenCalledWith(311, TX, 1);
    await expect(departmentApproverService.add(noUsers, 31, person)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(departmentApproverService.add(noUsers, 31, pointer)).resolves.toEqual({ id: 900 }); // a pointer needs no user list
  });

  it("needs the department edit right with a scope that covers the department", async () => {
    await expect(departmentApproverService.add(viewer, 31, person)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(departmentApproverService.add(otherOrgEditor, 31, person)).rejects.toMatchObject({ code: "FORBIDDEN" });
    repo.getDepartmentBrief.mockResolvedValueOnce({ ...BILLING, campus_id: 2 });
    await expect(departmentApproverService.add(manager, 31, person)).rejects.toMatchObject({ code: "DEPARTMENT_NOT_FOUND" });
  });
});

describe("end and switch off (never delete)", () => {
  const row = { id: 900, department_id: 31, approver_kind: "INCHARGE", effective_from: "2026-11-01", effective_to: null, is_active: 1 };

  it("ends a row on a last day not before its start; audited", async () => {
    repo.getApprover.mockResolvedValue(row);
    await expect(departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-10-31" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-12-31" });
    expect(repo.endApprover).toHaveBeenCalledWith(900, "2026-12-31", 1, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DEPARTMENT_APPROVER_ENDED" }), TX);
  });

  it("never re-opens an ended row by moving its end later; shortening is allowed", async () => {
    repo.getApprover.mockResolvedValue({ ...row, approver_kind: "HEAD", user_id: 5, effective_from: "2026-01-01", effective_to: "2026-05-31" });
    await expect(departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-07-31" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("only end earlier") });
    await departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-04-30" });
    expect(repo.endApprover).toHaveBeenCalledWith(900, "2026-04-30", 1, TX);
  });

  it("refuses an end that would overlap another row in force (HEAD: any other head; INCHARGE: the same person)", async () => {
    repo.getApprover.mockResolvedValue({ ...row, approver_kind: "HEAD", user_id: 5 });
    repo.countOverlapping.mockResolvedValueOnce(1);
    await expect(departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-12-31" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("one head at a time") });
    expect(repo.countOverlapping).toHaveBeenCalledWith({ departmentId: 31, kind: "HEAD", from: "2026-11-01", to: "2026-12-31", userId: null, exceptId: 900 }, TX);
    repo.getApprover.mockResolvedValue({ ...row, user_id: 311 });
    repo.countOverlapping.mockResolvedValueOnce(1);
    await expect(departmentApproverService.end(manager, 31, 900, { effectiveTo: "2026-12-31" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.countOverlapping).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "INCHARGE", userId: 311, exceptId: 900 }), TX);
    expect(repo.endApprover).not.toHaveBeenCalled();
  });

  it("switches a row off; a row of another department is not found", async () => {
    repo.getApprover.mockResolvedValue(row);
    await departmentApproverService.switchOff(manager, 31, 900);
    expect(repo.switchOffApprover).toHaveBeenCalledWith(900, 1, TX);
    repo.getApprover.mockResolvedValue({ ...row, department_id: 30 });
    await expect(departmentApproverService.switchOff(manager, 31, 900)).rejects.toMatchObject({ code: "DEPARTMENT_NOT_FOUND" });
  });
});

describe("approverState", () => {
  it("in force, starts later, ended, switched off", () => {
    const base = { is_active: 1, effective_from: "2026-11-01", effective_to: null };
    expect(approverState(base, "2026-11-23")).toBe("IN_FORCE");
    expect(approverState({ ...base, effective_from: "2026-12-01" }, "2026-11-23")).toBe("FUTURE");
    expect(approverState({ ...base, effective_to: "2026-11-10" }, "2026-11-23")).toBe("ENDED");
    expect(approverState({ ...base, is_active: 0 }, "2026-11-23")).toBe("OFF");
  });
});
