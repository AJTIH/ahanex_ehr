import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { LOCKED_TEXT, lockConn, periodReads } from "./lock-conn.js";

// Task 5: every write path that feeds pay calls the payroll month lock INSIDE its transaction, before its first write, with the date of the data.
// The real guard (payrollLockGuard + payrollPeriodRepository) runs against a fake connection (lock-conn.js); every other dependency is mocked.
// For each path: a LOCKED month -> the plain lock message and no write; an open month -> the call goes on and writes as before.
// This file: attendance requests (missed punch, one hour), leave applications, duty roster and holidays. See also the -leave-balance, -wage and
// -employment files beside it.

let conn = lockConn();
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(async (fn) => fn(conn)) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.7" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 12) } }));
vi.mock("@/features/approval/services/approvalService", () => ({ approvalService: { start: vi.fn(async () => ({ requestId: 40 })), cancel: vi.fn() } }));
vi.mock("@/features/approval/services/workflowService", () => ({ workflowService: { findFor: vi.fn(), loadVersionById: vi.fn() } }));
vi.mock("@/features/notification/services/notificationService", () => ({ notificationService: { existsSince: vi.fn(), notifyMany: vi.fn() } }));
vi.mock("@/features/hr-policy/services/hrPolicyService", () => ({ hrPolicyService: { getPolicy: vi.fn(async () => ({})) } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({ lockEmployment: vi.fn(async () => ({ id: 500, campus_id: 1 })) }));
vi.mock("@/features/leave-balance/services/leaveLedgerService", () => ({ leaveLedgerService: { postDebits: vi.fn(), reverseDebits: vi.fn(async () => 1) } }));
// attendance requests
vi.mock("@/features/attendance/services/attendanceMonthReader", () => ({ readEmployeeMonth: vi.fn(async () => ({ rows: [] })) }));
vi.mock("@/features/attendance-request/lib/build-request-context", () => ({
  resolveOwnEmploymentId: vi.fn(async () => 500), // the services find the employment before their transaction, then lock it
  loadOwnEmployment: vi.fn(),
  loadSettings: vi.fn(async () => ({ monthMax: 3, level1Max: 3, level2Max: 6 })),
  loadLive: vi.fn(async () => []),
  isHeadOfDepartment: vi.fn(async () => false),
  stepsFor: vi.fn(),
  todayOf: vi.fn(() => "2026-03-18"),
}));
vi.mock("@/features/attendance-request/rules/regularization-checks", () => ({ planRegularization: vi.fn(() => ({ errors: [], kind: "MISSED_PUNCH", nth: 1, monthNth: 1 })) }));
vi.mock("@/features/attendance-request/rules/one-hour-checks", async (importOriginal) => ({
  ...(await importOriginal()), // chooseOneHourKind stays real
  planOneHour: vi.fn(() => ({ errors: [], shiftEnd: "17:00", permittedFrom: "16:00", permittedTo: "17:00", nth: 1, monthNth: 1 })),
}));
vi.mock("@/features/attendance-request/repositories/attendanceRequestWriteRepository", () => ({
  insertRegularization: vi.fn(async () => 9),
  insertPermission: vi.fn(async () => 9),
  getRequest: vi.fn(),
  getRequestForUpdate: vi.fn(),
  setStatus: vi.fn(),
  setApprovalRequest: vi.fn(),
}));
vi.mock("@/features/leave-application/services/leaveDayReadService", () => ({ leaveDayReadService: { listForMany: vi.fn(async () => new Map()) } }));
vi.mock("@/features/roster/services/rosterReadService", () => ({ rosterReadService: { getPublishedDays: vi.fn(async () => []) } }));
// leave applications
vi.mock("@/features/leave-application/lib/build-leave-context", () => ({ buildLeaveContext: vi.fn(), campusToday: vi.fn(() => "2026-03-10") }));
vi.mock("@/features/leave-application/rules/leave-checks", async (importOriginal) => ({
  ...(await importOriginal()),
  planLeave: vi.fn(() => ({ errors: [], flags: [], days: [], leaveDays: 10, perType: new Map(), needsDirector: false, conversion: null })),
}));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({
  insertApplication: vi.fn(async () => 70),
  insertDays: vi.fn(),
  setApprovalRequest: vi.fn(),
  getApplication: vi.fn(),
  getApplicationForUpdate: vi.fn(),
  setStatus: vi.fn(),
  deactivateDays: vi.fn(),
  sumDaysByTypeOfApplication: vi.fn(async () => [{ leaveTypeId: 1, tenths: 10, firstDate: "2026-03-16" }]),
  getEmploymentContext: vi.fn(),
  getWaitingStep: vi.fn(),
}));
// roster
vi.mock("@/features/roster/services/rosterAccess", () => ({ requireRosterRight: vi.fn(async () => ({ id: 30, organizationId: 3, name: "Billing" })) }));
vi.mock("@/features/roster/services/rosterSettings", () => ({ getLockSettings: vi.fn(async () => ({})) }));
vi.mock("@/features/roster/rules/lock", () => ({ isLocked: vi.fn(() => false) }));
vi.mock("@/features/roster/rules/copy", () => ({ planCopy: vi.fn(() => ({ cells: [{ employmentId: 500, date: "2026-03-02", shiftId: 8 }], skipped: 0 })) }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({
  listHolidays: vi.fn(async () => []),
  ensurePeriod: vi.fn(),
  getPeriodForUpdate: vi.fn(),
  listApprovedShifts: vi.fn(async () => [{ id: 8 }]),
  listAssignmentWindows: vi.fn(async () => [{ employmentId: 500, employeeId: 41, organizationId: 3, from: "2026-03-01", to: "2026-03-31" }]),
  getEntriesForCells: vi.fn(async () => []),
  upsertEntries: vi.fn(),
  deleteEntries: vi.fn(),
  insertHistory: vi.fn(),
  refreshPeriod: vi.fn(async () => ({ token: "tok-2" })),
  insertPublishedBaseline: vi.fn(async () => 4),
  markPublished: vi.fn(async () => "tok-3"),
  listPeopleAll: vi.fn(async () => [{ employmentId: 500 }]),
  listEntriesForCopy: vi.fn(async () => []),
}));
// holidays
vi.mock("@/features/holiday/repositories/holidayRepository", () => ({
  findDuplicate: vi.fn(async () => null),
  insertRow: vi.fn(async () => 7),
  getRowForUpdate: vi.fn(),
  updateRow: vi.fn(),
  setActive: vi.fn(),
  bumpToken: vi.fn(async () => "tok-2"),
  listOrganizationIds: vi.fn(async () => []),
  insertOrganizations: vi.fn(),
  deleteOrganizations: vi.fn(),
}));
vi.mock("@/features/organization/repositories/organizationRepository", () => ({ listOrganizations: vi.fn(async () => [{ id: 3 }, { id: 4 }]) }));

const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { approvalService } = await import("@/features/approval/services/approvalService");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");
const requestContext = await import("@/features/attendance-request/lib/build-request-context");
const requestRepo = await import("@/features/attendance-request/repositories/attendanceRequestWriteRepository");
const leaveRepo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { buildLeaveContext } = await import("@/features/leave-application/lib/build-leave-context");
const rosterRepo = await import("@/features/roster/repositories/rosterRepository");
const holidayRepo = await import("@/features/holiday/repositories/holidayRepository");
const { regularizationService } = await import("@/features/attendance-request/services/regularizationService");
const { oneHourService } = await import("@/features/attendance-request/services/oneHourService");
const { leaveApplicationService } = await import("@/features/leave-application/services/leaveApplicationService");
const { rosterService } = await import("@/features/roster/services/rosterService");
const { holidayService } = await import("@/features/holiday/services/holidayService");

const me = () => ({ ...makeActor({ permissions: ["HR.MYATTEND.ACCESS"] }), personId: 77 });
const hr = () => makeActor({ permissions: ["HR.HOLIDAY.ACCESS", "HR.HOLIDAY.VIEW", "HR.HOLIDAY.ADD", "HR.HOLIDAY.EDIT"] });
const OWN = { employmentId: 500, employeeId: 41, organizationId: 3, departmentId: 30, campusId: 1, startedOn: "2025-01-01", endedOn: null, empNo: 4516, fullName: "Anil K" };
const request = (over = {}) => ({ id: 9, campusId: 1, no: 12, year: 2026, status: "PENDING", appliedBy: 10, approvalRequestId: 40, requestStatus: "PENDING", employmentId: 500, date: "2026-03-19", ...over });
const application = (over = {}) => ({
  id: 70, campusId: 1, applicationNo: 7, applicationYear: 2026, employmentId: 500, status: "PENDING", requestStatus: "PENDING", fromDate: "2026-03-16", toDate: "2026-04-02",
  leaveDays: 10, appliedBy: 10, organizationId: 3, departmentId: 30, ...over,
});

// Runs `call` twice: once with the month locked (refused with the message, `writes` untouched), once open (goes on; `wrote` checks the write happened).
async function expectGuarded(call, { writes, wrote }) {
  conn = lockConn({ locked: true });
  await expect(call(conn)).rejects.toThrow(LOCKED_TEXT);
  expect(periodReads(conn).length).toBeGreaterThan(0);
  for (const write of writes()) expect(write).not.toHaveBeenCalled();
  vi.clearAllMocks();
  conn = lockConn({ locked: false });
  await call(conn);
  expect(periodReads(conn).length).toBeGreaterThan(0);
  wrote();
}

beforeEach(() => {
  vi.clearAllMocks();
  conn = lockConn();
  requestContext.loadOwnEmployment.mockResolvedValue(OWN);
});

describe("attendance requests: missed-punch regularisation", () => {
  const REG = { date: "2026-03-19", missing: "OUT", claimedIn: "", claimedOut: "17:00", reason: "Forgot to punch out" };
  const writes = () => [sequenceService.nextNumber, requestRepo.insertRegularization, requestRepo.setStatus, approvalService.start, auditService.record];

  it("submit: the shift date's month", async () => {
    await expectGuarded(() => regularizationService.submit(me(), REG), { writes, wrote: () => expect(requestRepo.insertRegularization).toHaveBeenCalledTimes(1) });
  });

  it("applyApproved (the approval's execution handler)", async () => {
    requestRepo.getRequestForUpdate.mockResolvedValue(request());
    await expectGuarded((c) => regularizationService.applyApproved(c, me(), { subject_id: 9 }), {
      writes,
      wrote: () => expect(requestRepo.setStatus).toHaveBeenCalledWith("regularization", 9, "APPROVED", { decided: true }, expect.anything()),
    });
  });

  it("onRequestClosed (reject / return / withdraw through the close handler)", async () => {
    requestRepo.getRequestForUpdate.mockResolvedValue(request());
    await expectGuarded((c) => regularizationService.onRequestClosed(c, me(), { subject_id: 9 }, "REJECTED"), {
      writes,
      wrote: () => expect(requestRepo.setStatus).toHaveBeenCalledWith("regularization", 9, "REJECTED", { decided: true }, expect.anything()),
    });
  });
});

describe("attendance requests: one-hour permission", () => {
  const ONE = { date: "2026-03-19", reason: "Family matter" };
  const writes = () => [sequenceService.nextNumber, requestRepo.insertPermission, requestRepo.setStatus, approvalService.start, auditService.record];

  it("submit: the permission day's month", async () => {
    await expectGuarded(() => oneHourService.submit(me(), ONE), { writes, wrote: () => expect(requestRepo.insertPermission).toHaveBeenCalledTimes(1) });
  });

  it("applyApproved", async () => {
    requestRepo.getRequestForUpdate.mockResolvedValue(request());
    await expectGuarded((c) => oneHourService.applyApproved(c, me(), { subject_id: 9 }), { writes, wrote: () => expect(requestRepo.setStatus).toHaveBeenCalledTimes(1) });
  });

  it("onRequestClosed", async () => {
    requestRepo.getRequestForUpdate.mockResolvedValue(request());
    await expectGuarded((c) => oneHourService.onRequestClosed(c, me(), { subject_id: 9 }, "CANCELLED"), {
      writes,
      wrote: () => expect(requestRepo.setStatus).toHaveBeenCalledWith("oneHour", 9, "WITHDRAWN", { decided: false }, expect.anything()),
    });
  });

  it("cancel of an approved permission before its day", async () => {
    requestRepo.getRequestForUpdate.mockResolvedValue(request({ status: "APPROVED" }));
    leaveRepo.getEmploymentContext.mockResolvedValue({ personId: 77 });
    await expectGuarded(() => oneHourService.cancel(me(), 9, {}), {
      writes,
      wrote: () => expect(requestRepo.setStatus).toHaveBeenCalledWith("oneHour", 9, "CANCELLED", expect.objectContaining({ cancelledAt: true }), expect.anything()),
    });
  });
});

describe("leave applications", () => {
  const writes = () => [sequenceService.nextNumber, leaveRepo.insertApplication, leaveRepo.insertDays, leaveRepo.setStatus, leaveRepo.deactivateDays, leaveLedgerService.postDebits, leaveLedgerService.reverseDebits, auditService.record];
  const built = {
    ctx: { ...OWN, personId: 77, categoryId: 7 },
    typeRow: { counts_for_weekly_off: 1 },
    names: new Map(),
    inService: true,
    today: "2026-03-10",
    planInput: { type: { id: 1, code: "CL" }, settings: {}, existing: { balanceByType: new Map(), pendingByType: new Map() } },
  };

  it("submit: every month the leave touches (March to April here; March is locked)", async () => {
    buildLeaveContext.mockResolvedValue(built);
    await expectGuarded(() => leaveApplicationService.submit(me(), { employmentId: 500, leaveTypeId: 1, from: "2026-03-30", to: "2026-04-02", reason: "Family event" }), {
      writes,
      wrote: () => expect(leaveRepo.insertApplication).toHaveBeenCalledTimes(1),
    });
    // The range read covers both months of the leave.
    expect(periodReads(conn)[0][1]).toEqual([3, "2026-03", "2026-04"]);
  });

  it("submit: only the months the leave touches count (April locked refuses 30 Mar - 2 Apr, May locked does not)", async () => {
    buildLeaveContext.mockResolvedValue(built);
    const send = () => leaveApplicationService.submit(me(), { employmentId: 500, leaveTypeId: 1, from: "2026-03-30", to: "2026-04-02", reason: "Family event" });
    conn = lockConn({ lockedMonths: ["2026-04"] });
    await expect(send()).rejects.toThrow("Payroll for April 2026 is running or closed. This cannot change.");
    expect(leaveRepo.insertApplication).not.toHaveBeenCalled();
    conn = lockConn({ lockedMonths: ["2026-05"] });
    await send();
    expect(leaveRepo.insertApplication).toHaveBeenCalledTimes(1);
  });

  it("applyApproved: a locked month outside the leave does not block it", async () => {
    leaveRepo.getApplicationForUpdate.mockResolvedValue(application({ fromDate: "2026-04-06", toDate: "2026-04-07" }));
    conn = lockConn({ lockedMonths: ["2026-03"] });
    await leaveApplicationService.applyApproved(conn, me(), { subject_id: 70 });
    expect(leaveLedgerService.postDebits).toHaveBeenCalledTimes(1);
  });

  it("applyApproved: the debit is not taken in a locked month", async () => {
    leaveRepo.getApplicationForUpdate.mockResolvedValue(application());
    await expectGuarded((c) => leaveApplicationService.applyApproved(c, me(), { subject_id: 70 }), {
      writes,
      wrote: () => {
        expect(leaveLedgerService.postDebits).toHaveBeenCalledTimes(1);
        expect(leaveRepo.setStatus).toHaveBeenCalledWith(70, "APPROVED", { decided: true }, expect.anything());
      },
    });
  });

  it("onRequestClosed (reject / return / withdraw: withdraw reaches it through approvalService.cancel)", async () => {
    leaveRepo.getApplicationForUpdate.mockResolvedValue(application());
    await expectGuarded((c) => leaveApplicationService.onRequestClosed(c, me(), { subject_id: 70 }, "REJECTED"), {
      writes,
      wrote: () => expect(leaveRepo.deactivateDays).toHaveBeenCalledTimes(1),
    });
  });

  it("cancel of an approved leave (the employee's own, before it starts)", async () => {
    leaveRepo.getApplicationForUpdate.mockResolvedValue(application({ status: "APPROVED", fromDate: "2026-03-20", toDate: "2026-03-21" }));
    leaveRepo.getEmploymentContext.mockResolvedValue({ personId: 77 });
    await expectGuarded(() => leaveApplicationService.cancel(me(), 70, {}), {
      writes,
      wrote: () => {
        expect(leaveLedgerService.reverseDebits).toHaveBeenCalledTimes(1);
        expect(leaveRepo.setStatus).toHaveBeenCalledWith(70, "CANCELLED", expect.objectContaining({ cancelledAt: true }), expect.anything());
      },
    });
  });
});

describe("duty roster (the department, the roster month)", () => {
  const writes = () => [rosterRepo.ensurePeriod, rosterRepo.upsertEntries, rosterRepo.deleteEntries, rosterRepo.insertHistory, rosterRepo.insertPublishedBaseline, rosterRepo.markPublished, rosterRepo.refreshPeriod, auditService.record];
  const draft = { id: 300, status: "DRAFT", token: "tok-1", entryCount: 4 };

  it("save", async () => {
    rosterRepo.getPeriodForUpdate.mockResolvedValue(draft);
    await expectGuarded(() => rosterService.save(makeActor(), { departmentId: 30, changes: [{ employmentId: 500, date: "2026-03-02", shiftId: 8 }], tokens: { "2026-03-01": "tok-1" } }), {
      writes,
      wrote: () => expect(rosterRepo.upsertEntries).toHaveBeenCalledTimes(1),
    });
  });

  it("publish", async () => {
    rosterRepo.getPeriodForUpdate.mockResolvedValue(draft);
    await expectGuarded(() => rosterService.publish(makeActor(), { departmentId: 30, month: "2026-03-01", token: "tok-1" }), {
      writes,
      wrote: () => expect(rosterRepo.markPublished).toHaveBeenCalledTimes(1),
    });
  });

  it("copyPreviousMonth", async () => {
    rosterRepo.getPeriodForUpdate.mockResolvedValue({ ...draft, entryCount: 0 });
    await expectGuarded(() => rosterService.copyPreviousMonth(makeActor(), { departmentId: 30, month: "2026-03-01" }), {
      writes,
      wrote: () => expect(rosterRepo.upsertEntries).toHaveBeenCalledTimes(1),
    });
  });

  it("the roster calls assertRosterMonthOpen with the department id and the month", async () => {
    // save, publish and copyPreviousMonth each make ONE roster read on the department (id 30, from requireRosterRight) and the month, not the organization (3).
    // The read's first parameter is the roster department and its last is the 'YYYY-MM' month (see lock-conn.js).
    conn = lockConn({ locked: false });
    rosterRepo.getPeriodForUpdate.mockResolvedValue(draft);
    await rosterService.save(makeActor(), { departmentId: 30, changes: [{ employmentId: 500, date: "2026-03-02", shiftId: 8 }], tokens: { "2026-03-01": "tok-1" } });
    await rosterService.publish(makeActor(), { departmentId: 30, month: "2026-03-01", token: "tok-1" });
    rosterRepo.getPeriodForUpdate.mockResolvedValue({ ...draft, entryCount: 0 });
    await rosterService.copyPreviousMonth(makeActor(), { departmentId: 30, month: "2026-03-01" });
    const reads = periodReads(conn);
    expect(reads).toHaveLength(3);
    for (const [sql, params] of reads) {
      expect(sql).toContain("STRAIGHT_JOIN payroll_periods");
      expect(params[0]).toBe(30);
      expect(params[7]).toBe("2026-03");
    }
    // Another department (31) of the same organization Locked for March does not stop department 30's roster; department 30 Locked does.
    vi.clearAllMocks();
    conn = lockConn({ locks: [{ departmentId: 31, organizationId: 3, month: "2026-03" }] });
    rosterRepo.getPeriodForUpdate.mockResolvedValue(draft);
    await rosterService.publish(makeActor(), { departmentId: 30, month: "2026-03-01", token: "tok-1" });
    expect(rosterRepo.markPublished).toHaveBeenCalledTimes(1);
    vi.clearAllMocks();
    conn = lockConn({ locks: [{ departmentId: 30, organizationId: 3, month: "2026-03" }] });
    await expect(rosterService.publish(makeActor(), { departmentId: 30, month: "2026-03-01", token: "tok-1" })).rejects.toThrow(LOCKED_TEXT);
    expect(rosterRepo.markPublished).not.toHaveBeenCalled();
  });
});

describe("holidays (a holiday changes how its day reads; not on the plan's first list, added by Task 5)", () => {
  const writes = () => [holidayRepo.insertRow, holidayRepo.updateRow, holidayRepo.setActive, holidayRepo.insertOrganizations, holidayRepo.deleteOrganizations, auditService.record];
  const row = { id: 7, campus_id: 1, holiday_date: "2026-03-10", name: "Local holiday", holiday_type: "FESTIVAL", is_active: 1, updated_token: "tok-1" };

  it("create (every organization of the campus)", async () => {
    await expectGuarded(() => holidayService.create(hr(), { holidayDate: "2026-03-10", name: "Local holiday", holidayType: "FESTIVAL" }), {
      writes,
      wrote: () => expect(holidayRepo.insertRow).toHaveBeenCalledTimes(1),
    });
  });

  it("update of the date (the old and the new day)", async () => {
    holidayRepo.getRowForUpdate.mockResolvedValue(row);
    await expectGuarded(() => holidayService.update(hr(), 7, { holidayDate: "2026-04-10", name: "Local holiday", holidayType: "FESTIVAL", isActive: true }), {
      writes,
      wrote: () => expect(holidayRepo.updateRow).toHaveBeenCalledTimes(1),
    });
  });

  it("a name-only edit is not checked", async () => {
    holidayRepo.getRowForUpdate.mockResolvedValue(row);
    conn = lockConn({ locked: true });
    await holidayService.update(hr(), 7, { holidayDate: "2026-03-10", name: "Renamed holiday", holidayType: "FESTIVAL", isActive: true });
    expect(periodReads(conn)).toHaveLength(0);
    expect(holidayRepo.updateRow).toHaveBeenCalledTimes(1);
  });

  it("setActive", async () => {
    holidayRepo.getRowForUpdate.mockResolvedValue(row);
    await expectGuarded(() => holidayService.setActive(hr(), 7, false), { writes, wrote: () => expect(holidayRepo.setActive).toHaveBeenCalledTimes(1) });
  });

  it("saveOrganizations", async () => {
    holidayRepo.getRowForUpdate.mockResolvedValue(row);
    holidayRepo.listOrganizationIds.mockResolvedValue([3]);
    await expectGuarded(() => holidayService.saveOrganizations(hr(), 7, { organizationIds: [3, 4], expectedUpdatedAt: "tok-1" }), {
      writes,
      wrote: () => expect(holidayRepo.insertOrganizations).toHaveBeenCalledTimes(1),
    });
  });
});
