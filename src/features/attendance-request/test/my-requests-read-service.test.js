import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/attendance-request/lib/build-request-context", () => ({ todayOf: vi.fn(() => "2027-03-20") }));
vi.mock("@/features/attendance-request/repositories/attendanceRequestWriteRepository", () => ({
  listMine: vi.fn(),
  countMine: vi.fn(),
  listYears: vi.fn(),
  listWaitingSteps: vi.fn(),
}));

const employmentRepo = await import("@/features/employee/repositories/employmentRepository");
const repo = await import("@/features/attendance-request/repositories/attendanceRequestWriteRepository");
const { myRequestsReadService } = await import("@/features/attendance-request/services/myRequestsReadService");

const me = (over = {}) => ({ ...makeActor({ permissions: ["HR.MYATTEND.ACCESS"] }), personId: 77, ...over });
const regRow = (over = {}) => ({ id: 1, year: 2027, no: 3, date: "2027-03-19", status: "PENDING", reason: "Forgot", nthInYear: 1, approvalRequestId: 40, requestStatus: "PENDING", appliedBy: 10, submittedAt: "2027-03-20T04:00:00.000Z", missing: "OUT", claimedIn: null, claimedOut: "17:00", ...over });
const permRow = (over = {}) => ({ id: 2, year: 2027, no: 4, date: "2027-03-22", status: "APPROVED", reason: "Family", nthInYear: 1, approvalRequestId: 41, requestStatus: "APPROVED", appliedBy: 10, submittedAt: "2027-03-20T04:00:00.000Z", permittedFrom: "16:00", permittedTo: "17:00", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  employmentRepo.findLatestEmployment.mockResolvedValue({ id: 500 });
  repo.listMine.mockImplementation(async (kind) => (kind === "regularization" ? [regRow()] : [permRow()]));
  repo.countMine.mockResolvedValue(1);
  repo.listYears.mockResolvedValue([2026]);
  repo.listWaitingSteps.mockResolvedValue(new Map([[40, { stageName: "Head of department", held: false, approverNames: ["Dr Head"] }]]));
});

describe("myRequestsReadService.getMyRequests", () => {
  it("reads the signed-in person's own requests through the login's person and shapes the rows", async () => {
    const result = await myRequestsReadService.getMyRequests(me(), {}, { nowMs: 1 });
    expect(employmentRepo.findLatestEmployment).toHaveBeenCalledWith(77);
    expect(repo.listMine.mock.calls.map((c) => [c[0], c[1]])).toEqual([["regularization", 500], ["oneHour", 500]]);
    expect(result).toMatchObject({ state: "OK", employmentId: 500, today: "2027-03-20", year: 2027, years: [2027, 2026] });
    expect(result.regularizations.items[0]).toMatchObject({
      id: 1,
      kind: "regularization",
      label: "MP-2027-000003",
      date: "2027-03-19",
      status: "PENDING",
      requestId: 40,
      missing: "OUT",
      claimedOut: "17:00",
      canWithdraw: true,
      canCancel: false,
      waiting: { stageName: "Head of department", approverNames: ["Dr Head"] },
    });
    expect(result.permissions.items[0]).toMatchObject({ kind: "oneHour", label: "OH-2027-000004", permittedFrom: "16:00", permittedTo: "17:00", canWithdraw: false, canCancel: true, waiting: null });
  });

  it("an id, an Emp No or a person in the query is never used: the employment comes only from the login", async () => {
    await myRequestsReadService.getMyRequests(me(), { employmentId: 999, personId: 1, empNo: "E9999", year: "2027" }, {});
    expect(employmentRepo.findLatestEmployment).toHaveBeenCalledWith(77);
    expect(repo.listMine.mock.calls.every((c) => c[1] === 500)).toBe(true);
  });

  it("can withdraw only the request the person sent, only while it waits, and cancel only an approved permission before its day", async () => {
    repo.listMine.mockImplementation(async (kind) =>
      kind === "regularization"
        ? [regRow({ appliedBy: 99 }), regRow({ id: 5, status: "APPROVED", requestStatus: "APPROVED" }), regRow({ id: 6, requestStatus: "APPROVED" })]
        : [permRow({ date: "2027-03-20" }), permRow({ id: 7, status: "PENDING", requestStatus: "PENDING" }), permRow({ id: 8, date: "2027-03-21" })],
    );
    const result = await myRequestsReadService.getMyRequests(me(), {}, {});
    expect(result.regularizations.items.map((r) => r.canWithdraw)).toEqual([false, false, false]);
    expect(result.permissions.items.map((r) => [r.canWithdraw, r.canCancel])).toEqual([[false, false], [true, false], [false, true]]); // today (2027-03-20) is not "before its day"
  });

  it("only a waiting request shows where it waits", async () => {
    repo.listMine.mockImplementation(async (kind) => (kind === "regularization" ? [regRow({ status: "APPROVED" })] : []));
    const result = await myRequestsReadService.getMyRequests(me(), {}, {});
    expect(result.regularizations.items[0].waiting).toBeNull();
  });

  it("reads one year and one page of each list, and asks for the steps of the waiting ones only", async () => {
    await myRequestsReadService.getMyRequests(me(), { year: "2026", regularizationPage: "3", permissionPage: "2" }, {});
    expect(repo.listMine).toHaveBeenCalledWith("regularization", 500, { year: 2026, limit: 25, offset: 50 });
    expect(repo.listMine).toHaveBeenCalledWith("oneHour", 500, { year: 2026, limit: 25, offset: 25 });
    expect(repo.countMine).toHaveBeenCalledWith("regularization", 500, { year: 2026 });
    expect(repo.listWaitingSteps).toHaveBeenCalledWith([40]);
  });

  it("offers the current year first and the years that have requests", async () => {
    repo.listYears.mockImplementation(async (kind) => (kind === "regularization" ? [2025, 2027] : [2026]));
    expect((await myRequestsReadService.getMyRequests(me(), {}, {})).years).toEqual([2027, 2026, 2025]);
  });

  it("refuses a bad year or page with a validation error, reading nothing", async () => {
    await expect(myRequestsReadService.getMyRequests(me(), { year: "1999" }, {})).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.listMine).not.toHaveBeenCalled();
  });

  it("a login with no linked person gets NOT_LINKED and a person with no employment gets NO_EMPLOYMENT, and nothing is read", async () => {
    expect(await myRequestsReadService.getMyRequests(me({ personId: null }), {}, {})).toEqual({ state: "NOT_LINKED" });
    expect(employmentRepo.findLatestEmployment).not.toHaveBeenCalled();
    employmentRepo.findLatestEmployment.mockResolvedValue(null);
    expect(await myRequestsReadService.getMyRequests(me(), {}, {})).toEqual({ state: "NO_EMPLOYMENT" });
    expect(repo.listMine).not.toHaveBeenCalled();
  });

  it("never returns the internal Emp ID", async () => {
    const result = await myRequestsReadService.getMyRequests(me(), {}, {});
    expect(JSON.stringify(result)).not.toMatch(/empId|emp_id/);
  });
});
