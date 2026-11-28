import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.7" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(async (fn) => fn({ tag: "conn" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn() } }));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { start: vi.fn(), cancel: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({ lockEmployment: vi.fn() }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({ getEmploymentContext: vi.fn() }));
vi.mock("@/features/leave-application/services/leaveDayReadService", () => ({ leaveDayReadService: { listForMany: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({ listHolidays: vi.fn() }));
vi.mock("@/features/roster/services/rosterReadService", () => ({ rosterReadService: { getPublishedDays: vi.fn() } }));
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({ readEmployeeMonth: vi.fn() }));
vi.mock("@/features/attendance-request/lib/build-request-context", () => ({
  resolveOwnEmploymentId: vi.fn(),
  loadOwnEmployment: vi.fn(),
  loadSettings: vi.fn(),
  loadLive: vi.fn(),
  isHeadOfDepartment: vi.fn(),
  stepsFor: vi.fn(),
  todayOf: vi.fn(() => "2027-03-20"),
}));
vi.mock("@/features/attendance-request/repositories/attendanceRequestWriteRepository", () => ({
  insertRegularization: vi.fn(),
  insertPermission: vi.fn(),
  getRequest: vi.fn(),
  getRequestForUpdate: vi.fn(),
  setStatus: vi.fn(),
  setApprovalRequest: vi.fn(),
  listLive: vi.fn(),
  listMine: vi.fn(),
  countMine: vi.fn(),
  listYears: vi.fn(),
  listWaitingSteps: vi.fn(),
}));

const repo = await import("@/features/attendance-request/repositories/attendanceRequestWriteRepository");
const context = await import("@/features/attendance-request/lib/build-request-context");
const leaveRepo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { auditService } = await import("@/services/auditService");
const { regularizationService } = await import("@/features/attendance-request/services/regularizationService");
const creditRepo = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const { oneHourService } = await import("@/features/attendance-request/services/oneHourService");
const { myRequestsReadService } = await import("@/features/attendance-request/services/myRequestsReadService");
const employmentRepo = await import("@/features/employee/repositories/employmentRepository");

const RIGHT = "HR.MYATTEND.ACCESS";
const me = (over = {}) => ({ ...makeActor({ permissions: [RIGHT] }), personId: 77, ...over });
const REG = { date: "2027-03-19", missing: "OUT", claimedIn: "", claimedOut: "17:00", reason: "Forgot to punch out" };
const ONE = { date: "2027-03-22", reason: "Family matter" };
const row = (over = {}) => ({ id: 9, campusId: 1, no: 12, year: 2027, status: "PENDING", appliedBy: 10, approvalRequestId: 40, requestStatus: "PENDING", employmentId: 500, date: "2027-03-22", ...over });

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each([
  ["regularizationService", regularizationService, "KIND_REG", "REGULARIZATION", "Missed-punch request MP-2027-000012"],
  ["oneHourService", oneHourService, "KIND_ONE", "ONE_HOUR", "One-hour permission OH-2027-000012"],
])("%s: the lifecycle the approval engine drives", (name, service, _kind, auditPrefix, label) => {
  it("applyApproved marks a waiting request APPROVED once, with its audit row, and does nothing the second time", async () => {
    repo.getRequestForUpdate.mockResolvedValueOnce(row({ status: "PENDING" })).mockResolvedValueOnce(row({ status: "APPROVED" }));
    const conn = { tag: "c" };
    await service.applyApproved(conn, me(), { subject_id: 9 });
    expect(repo.setStatus).toHaveBeenCalledTimes(1);
    expect(repo.setStatus.mock.calls[0][2]).toBe("APPROVED");
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: expect.stringMatching(/_APPROVED$/), summary: expect.stringContaining(label), ipAddress: "10.0.0.7" });
    expect(auditService.record.mock.calls[0][1]).toBe(conn); // the same transaction
    await service.applyApproved(conn, me(), { subject_id: 9 });
    expect(repo.setStatus).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it("applyApproved refuses a request that is gone or already ended", async () => {
    repo.getRequestForUpdate.mockResolvedValueOnce(null).mockResolvedValueOnce(row({ status: "REJECTED" }));
    await expect(service.applyApproved({}, me(), { subject_id: 9 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.applyApproved({}, me(), { subject_id: 9 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.setStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["REJECTED", "REJECTED", true],
    ["RETURNED", "RETURNED", true],
    ["CANCELLED", "WITHDRAWN", false],
  ])("onRequestClosed %s makes the request %s, frees the day and writes %s%s audit", async (outcome, status, decided) => {
    repo.getRequestForUpdate.mockResolvedValue(row({ status: "PENDING" }));
    await service.onRequestClosed({ tag: "c" }, me(), { subject_id: 9 }, outcome);
    expect(repo.setStatus).toHaveBeenCalledWith(expect.any(String), 9, status, { decided }, { tag: "c" });
    expect(auditService.record.mock.calls[0][0].eventType).toBe(`${auditPrefix === "REGULARIZATION" ? "REGULARIZATION" : "ONE_HOUR"}_${status}`);
  });

  it("onRequestClosed does nothing for a request that is not waiting any more, and refuses an unknown outcome", async () => {
    repo.getRequestForUpdate.mockResolvedValueOnce(row({ status: "APPROVED" })).mockResolvedValueOnce(null);
    await service.onRequestClosed({}, me(), { subject_id: 9 }, "REJECTED");
    await service.onRequestClosed({}, me(), { subject_id: 9 }, "REJECTED");
    expect(repo.setStatus).not.toHaveBeenCalled();
    repo.getRequestForUpdate.mockResolvedValueOnce(row({ status: "PENDING" }));
    await expect(service.onRequestClosed({}, me(), { subject_id: 9 }, "EXPIRED")).rejects.toThrow(/Unknown outcome/);
  });

  it("withdraw ends the approval request of the sender's own waiting request", async () => {
    repo.getRequest.mockResolvedValue(row());
    await expect(service.withdraw(me(), 9)).resolves.toEqual({ ok: true });
    expect(approvalService.cancel).toHaveBeenCalledWith(expect.objectContaining({ personId: 77 }), 40);
  });

  it("withdraw is NOT_FOUND for another person's request, another campus's request and a missing one", async () => {
    for (const found of [row({ appliedBy: 999 }), row({ campusId: 2 }), null]) {
      repo.getRequest.mockResolvedValueOnce(found);
      await expect(service.withdraw(me(), 9)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(approvalService.cancel).not.toHaveBeenCalled();
  });

  it("withdraw is refused once the request is decided or has no approval request", async () => {
    for (const found of [row({ status: "APPROVED" }), row({ approvalRequestId: null }), row({ requestStatus: "APPROVED" })]) {
      repo.getRequest.mockResolvedValueOnce(found);
      await expect(service.withdraw(me(), 9)).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(approvalService.cancel).not.toHaveBeenCalled();
  });

  it("withdraw takes only a whole positive number as the id", async () => {
    for (const bad of ["abc", 0, -3, 1.5, null]) await expect(service.withdraw(me(), bad)).rejects.toBeTruthy();
    expect(repo.getRequest).not.toHaveBeenCalled();
  });
});

describe("oneHourService.cancel", () => {
  const approved = (over = {}) => row({ status: "APPROVED", ...over });

  it("cancels the employee's own approved permission before its day, recording who and why", async () => {
    repo.getRequestForUpdate.mockResolvedValue(approved());
    leaveRepo.getEmploymentContext.mockResolvedValue({ personId: 77 });
    await expect(oneHourService.cancel(me(), 9, { reason: "Plans changed" }, { nowMs: 1 })).resolves.toEqual({ ok: true });
    expect(repo.setStatus).toHaveBeenCalledWith(expect.any(String), 9, "CANCELLED", { cancelledAt: true, cancelledBy: 10, cancelReason: "Plans changed" }, { tag: "conn" });
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "ONE_HOUR_CANCELLED" });
  });

  it("is NOT_FOUND for somebody else's permission and for another campus's", async () => {
    repo.getRequestForUpdate.mockResolvedValue(approved());
    leaveRepo.getEmploymentContext.mockResolvedValue({ personId: 5 });
    await expect(oneHourService.cancel(me(), 9, {}, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    repo.getRequestForUpdate.mockResolvedValue(approved({ campusId: 2 }));
    await expect(oneHourService.cancel(me(), 9, {}, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(oneHourService.cancel(me({ personId: null }), 9, {}, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.setStatus).not.toHaveBeenCalled();
  });

  it("is refused for a request that is not approved, and on or after its day", async () => {
    leaveRepo.getEmploymentContext.mockResolvedValue({ personId: 77 });
    repo.getRequestForUpdate.mockResolvedValueOnce(row({ status: "PENDING" }));
    await expect(oneHourService.cancel(me(), 9, {}, {})).rejects.toMatchObject({ code: "CONFLICT" });
    context.todayOf.mockReturnValueOnce("2027-03-22"); // the permitted day itself
    repo.getRequestForUpdate.mockResolvedValueOnce(approved());
    await expect(oneHourService.cancel(me(), 9, {}, {})).rejects.toThrow(/before its day/);
    expect(repo.setStatus).not.toHaveBeenCalled();
  });
});

// Two sends of one person must queue on the employment lock BEFORE anything is read in the transaction: under REPEATABLE READ the first plain read fixes the
// snapshot, so a lock taken after it would let the second send count the requests from before the first one committed (the monthly and yearly limits, the kind).
describe.each([
  ["regularizationService.submit", (actor) => regularizationService.submit(actor, REG)],
  ["oneHourService.submit", (actor) => oneHourService.submit(actor, ONE)],
])("%s: the employment is locked before anything is read in the transaction", (_name, send) => {
  it("finds the employment outside the transaction, locks it first, and only then reads the context", async () => {
    context.resolveOwnEmploymentId.mockResolvedValue(500);
    context.loadOwnEmployment.mockRejectedValue(new Error("stop after the context"));
    await expect(send(me())).rejects.toThrow("stop after the context");
    expect(context.resolveOwnEmploymentId).toHaveBeenCalledTimes(1);
    expect(creditRepo.lockEmployment).toHaveBeenCalledWith(500, { tag: "conn" });
    expect(creditRepo.lockEmployment.mock.invocationCallOrder[0]).toBeLessThan(context.loadOwnEmployment.mock.invocationCallOrder[0]);
  });
});

// Every entry point checks the My attendance right on the server before touching anything (rule 3): hiding the buttons is not authorization.
describe("the right HR.MYATTEND.ACCESS is checked in every entry point", () => {
  const untouched = () => {
    expect(context.loadOwnEmployment).not.toHaveBeenCalled();
    expect(repo.getRequest).not.toHaveBeenCalled();
    expect(repo.getRequestForUpdate).not.toHaveBeenCalled();
    expect(repo.insertRegularization).not.toHaveBeenCalled();
    expect(repo.insertPermission).not.toHaveBeenCalled();
    expect(approvalService.start).not.toHaveBeenCalled();
    expect(approvalService.cancel).not.toHaveBeenCalled();
    expect(employmentRepo.findLatestEmployment).not.toHaveBeenCalled();
  };
  const calls = [
    ["regularizationService.preview", (actor) => regularizationService.preview(actor, REG)],
    ["regularizationService.submit", (actor) => regularizationService.submit(actor, REG)],
    ["regularizationService.withdraw", (actor) => regularizationService.withdraw(actor, 9)],
    ["oneHourService.preview", (actor) => oneHourService.preview(actor, ONE)],
    ["oneHourService.submit", (actor) => oneHourService.submit(actor, ONE)],
    ["oneHourService.withdraw", (actor) => oneHourService.withdraw(actor, 9)],
    ["oneHourService.cancel", (actor) => oneHourService.cancel(actor, 9, {})],
    ["myRequestsReadService.getMyRequests", (actor) => myRequestsReadService.getMyRequests(actor, {})],
  ];
  describe.each(calls)("%s", (_name, call) => {
    it("refuses no session, a login without the right, the right held at another campus and the right held for only a part, touching nothing", async () => {
      await expect(Promise.resolve().then(() => call(null))).rejects.toBeTruthy();
      await expect(call(makeActor({ permissions: ["DASHBOARD.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      await expect(call(makeActor({ permissions: [], elsewhere: [RIGHT] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
      for (const grant of [{ organizationIds: [3] }, { departmentIds: [30] }, { self: true }]) {
        await expect(call(makeActor({ permissions: [], scoped: { [RIGHT]: grant } }))).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      untouched();
    });
  });
});
