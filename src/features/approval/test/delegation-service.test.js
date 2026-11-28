import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { delegationSchema } from "@/features/approval/validation/delegation-validation";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { notify: vi.fn(), notifyMany: vi.fn() } }));
vi.mock("@/features/approval/repositories/approverLookupRepository", () => ({ activeUserAtCampus: vi.fn(), listActivePeople: vi.fn() }));
vi.mock("@/features/approval/repositories/subjectRepository", () => ({ getEmployeeSubject: vi.fn() }));
vi.mock("@/features/approval/repositories/requestRepository", () => ({ insertAssignment: vi.fn() }));
vi.mock("@/features/approval/repositories/delegationRepository", () => ({
  insert: vi.fn(), getForUpdate: vi.fn(), list: vi.fn(), count: vi.fn(), countOverlapping: vi.fn(), end: vi.fn(), listOpenAssignmentsOf: vi.fn(), cancelDelegatedAssignments: vi.fn(),
}));

const lookup = await import("@/features/approval/repositories/approverLookupRepository");
const subjectRepo = await import("@/features/approval/repositories/subjectRepository");
const requestRepo = await import("@/features/approval/repositories/requestRepository");
const repo = await import("@/features/approval/repositories/delegationRepository");
const { delegationService } = await import("@/features/approval/services/delegationService");

const dayFromToday = (n) => new Date(Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const TODAY = dayFromToday(0);
const FUTURE = dayFromToday(20);
const FUTURE_END = dayFromToday(30);
const user = makeActor({ id: 31, permissions: ["APPROVAL_DELEGATION.ACCESS", "APPROVAL_DELEGATION.VIEW", "APPROVAL_DELEGATION.ADD"] });
const admin = makeActor({ id: 10, permissions: ["APPROVAL_DELEGATION.ACCESS", "APPROVAL_DELEGATION.VIEW", "APPROVAL_DELEGATION.ADD", "APPROVAL_DELEGATION.EDIT"] });
const input = (patch = {}) => ({ delegateUserId: 88, fromDate: TODAY, toDate: FUTURE_END, reason: "On leave", ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  lookup.activeUserAtCampus.mockResolvedValue(true);
  repo.countOverlapping.mockResolvedValue(0);
  repo.insert.mockResolvedValue(4);
  repo.listOpenAssignmentsOf.mockResolvedValue([]);
});

describe("delegationSchema", () => {
  it("refuses an end before the start, a real-looking impossible date and more than 366 days", () => {
    expect(delegationSchema.safeParse(input({ fromDate: "2026-12-10", toDate: "2026-12-01" })).success).toBe(false);
    expect(delegationSchema.safeParse(input({ fromDate: "2026-02-31" })).success).toBe(false);
    expect(delegationSchema.safeParse(input({ fromDate: "2026-01-01", toDate: "2027-12-31" })).success).toBe(false);
  });

  it("refuses handing approvals to oneself when the delegator is named", () => {
    expect(delegationSchema.safeParse(input({ delegatorUserId: 88, delegateUserId: 88 })).success).toBe(false);
  });
});

describe("delegationService.create", () => {
  it("hands the user's own approvals over and reaches the stages already waiting", async () => {
    repo.listOpenAssignmentsOf.mockResolvedValue([{ request_stage_id: 101, subject_employee_id: 55 }]);
    subjectRepo.getEmployeeSubject.mockResolvedValue({ user_id: 500 });
    const result = await delegationService.create(user, input());
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ delegatorUserId: 31, delegateUserId: 88 }), TX);
    expect(requestRepo.insertAssignment).toHaveBeenCalledWith(101, 88, TX, 4);
    expect(result).toEqual({ id: 4, reached: 1 });
  });

  it("does not hand a waiting approval to the person the document is about", async () => {
    repo.listOpenAssignmentsOf.mockResolvedValue([{ request_stage_id: 101, subject_employee_id: 55 }]);
    subjectRepo.getEmployeeSubject.mockResolvedValue({ user_id: 88 });
    const result = await delegationService.create(user, input());
    expect(requestRepo.insertAssignment).not.toHaveBeenCalled();
    expect(result.reached).toBe(0);
  });

  it("refuses to hand over somebody else's approvals without the Edit right", async () => {
    await expect(delegationService.create(user, input({ delegatorUserId: 77 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets an administrator hand over for another person", async () => {
    await delegationService.create(admin, input({ delegatorUserId: 77 }));
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ delegatorUserId: 77 }), TX);
  });

  it("refuses a delegate who is not an active user, a period already past, and an overlapping hand-over", async () => {
    lookup.activeUserAtCampus.mockResolvedValue(false);
    await expect(delegationService.create(user, input())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    lookup.activeUserAtCampus.mockResolvedValue(true);
    await expect(delegationService.create(user, input({ fromDate: dayFromToday(-10), toDate: dayFromToday(-5) }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.countOverlapping.mockResolvedValue(1);
    await expect(delegationService.create(user, input({ fromDate: FUTURE, toDate: FUTURE_END }))).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("does not reach waiting approvals when the hand-over starts later", async () => {
    await delegationService.create(user, input({ fromDate: FUTURE, toDate: FUTURE_END }));
    expect(repo.listOpenAssignmentsOf).not.toHaveBeenCalled();
  });
});

describe("delegationService.end", () => {
  const row = (patch = {}) => ({ id: 4, campus_id: 1, delegator_user_id: 31, is_active: 1, ...patch });

  it("ends the user's own hand-over and cancels what it gave the delegate", async () => {
    repo.getForUpdate.mockResolvedValue(row());
    await delegationService.end(user, 4);
    expect(repo.end).toHaveBeenCalledWith(4, TX);
    expect(repo.cancelDelegatedAssignments).toHaveBeenCalledWith(4, TX);
  });

  it("refuses to end somebody else's hand-over without the Edit right", async () => {
    repo.getForUpdate.mockResolvedValue(row({ delegator_user_id: 77 }));
    await expect(delegationService.end(user, 4)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("is not found in another campus", async () => {
    repo.getForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(delegationService.end(user, 4)).rejects.toMatchObject({ code: "APPROVAL_DELEGATION_NOT_FOUND" });
  });
});

describe("delegationService.list", () => {
  it("shows only the user's own hand-overs, and every one to an administrator", async () => {
    repo.list.mockResolvedValue([]);
    repo.count.mockResolvedValue(0);
    await delegationService.list(user);
    expect(repo.list).toHaveBeenLastCalledWith(1, 31, expect.objectContaining({ all: false }));
    await delegationService.list(admin);
    expect(repo.list).toHaveBeenLastCalledWith(1, 10, expect.objectContaining({ all: true }));
  });

  it("refuses a caller with no delegation right", async () => {
    await expect(delegationService.list(makeActor({ id: 99 }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
