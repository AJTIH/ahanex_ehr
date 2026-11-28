import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRosterMonthOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(async () => null) }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({
  getDepartment: vi.fn(),
  listApprovedShifts: vi.fn(),
  listAssignmentWindows: vi.fn(),
  ensurePeriod: vi.fn(),
  getPeriodForUpdate: vi.fn(),
  getEntriesForCells: vi.fn(),
  upsertEntries: vi.fn(),
  deleteEntries: vi.fn(),
  insertHistory: vi.fn(),
  refreshPeriod: vi.fn(),
}));

const repo = await import("@/features/roster/repositories/rosterRepository");
const { auditService } = await import("@/services/auditService");
const { rosterService } = await import("@/features/roster/services/rosterService");

const EDIT = "HR.ROSTER.EDIT";
const DEPARTMENT = { id: 30, organizationId: 3, organizationName: "Hospital", name: "Billing", hasChildren: false, isActive: true };
const NOW = new Date("2027-03-10T06:00:00Z"); // March and April are open
const editor = () => makeActor({ id: 10, permissions: [], scoped: { [EDIT]: { departmentIds: [30] } } });

const period = (month, over = {}) => ({ id: Number(month.slice(5, 7)) * 100, month, status: "DRAFT", token: `tok-${month}`, entryCount: 4, publishedAt: null, ...over });
const periodsByMonth = {};
const input = (changes, tokens = { "2027-03-01": "tok-2027-03-01" }) => ({ departmentId: 30, changes, tokens });
const cell = (over = {}) => ({ employmentId: 1, date: "2027-03-05", shiftId: 7, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(periodsByMonth)) delete periodsByMonth[key];
  repo.getDepartment.mockResolvedValue(DEPARTMENT);
  repo.listApprovedShifts.mockResolvedValue([{ id: 7 }, { id: 8 }]);
  repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-01-01", to: "2027-12-31" }]);
  repo.ensurePeriod.mockImplementation(async ({ monthIso }) => period(monthIso).id);
  repo.getPeriodForUpdate.mockImplementation(async (_dept, month) => periodsByMonth[month] ?? period(month));
  repo.getEntriesForCells.mockResolvedValue([]);
  repo.refreshPeriod.mockImplementation(async (id) => ({ entryCount: 5, token: `new-${id}` }));
});

describe("rosterService.save", () => {
  it("writes the cell into the draft with the term and organization of the assignment, no history, one audit row in the transaction", async () => {
    const result = await rosterService.save(editor(), input([cell()]), { now: NOW });
    expect(repo.upsertEntries).toHaveBeenCalledTimes(1);
    const [rows, userId, conn] = repo.upsertEntries.mock.calls[0];
    expect(rows).toEqual([expect.objectContaining({ periodId: 300, employmentId: 1, employeeId: 11, departmentId: 30, organizationId: 3, date: "2027-03-05", slotNo: 1, shiftId: 7, source: "MANUAL" })]);
    expect(userId).toBe(10);
    expect(conn).toBe(TX);
    expect(repo.insertHistory).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "ROSTER_SAVED", actorUserId: 10, newValues: { departmentId: 30, saved: 1, cleared: 0 } });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    expect(result).toEqual({ saved: 1, cleared: 0, periods: [{ month: "2027-03-01", token: "new-300" }] });
  });

  it("clears a cell with a null duty code (delete, no history on a draft)", async () => {
    repo.getEntriesForCells.mockResolvedValue([{ employmentId: 1, date: "2027-03-05", slotNo: 1, shiftId: 7, code: "M" }]);
    const result = await rosterService.save(editor(), input([cell({ shiftId: null })]), { now: NOW });
    expect(repo.deleteEntries).toHaveBeenCalledWith(30, [{ employmentId: 1, date: "2027-03-05", slotNo: 1 }], TX);
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(result).toMatchObject({ saved: 0, cleared: 1 });
  });

  it("skips a cell that already holds that duty code, and writes nothing and no audit row when nothing changed", async () => {
    repo.getEntriesForCells.mockResolvedValue([{ employmentId: 1, date: "2027-03-05", slotNo: 1, shiftId: 7, code: "M" }]);
    const result = await rosterService.save(editor(), input([cell()]), { now: NOW });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(repo.refreshPeriod).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(result).toEqual({ saved: 0, cleared: 0, periods: [{ month: "2027-03-01", token: "tok-2027-03-01" }] });
  });

  it("refuses a stale token as a conflict and writes nothing", async () => {
    await expect(rosterService.save(editor(), input([cell()], { "2027-03-01": "old" }), { now: NOW })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(repo.deleteEntries).not.toHaveBeenCalled();
  });

  it("accepts a null token only for an empty draft; a month that has entries since is a conflict", async () => {
    periodsByMonth["2027-03-01"] = period("2027-03-01", { entryCount: 0, token: "fresh" });
    await expect(rosterService.save(editor(), input([cell()], { "2027-03-01": null }), { now: NOW })).resolves.toMatchObject({ saved: 1 });
    periodsByMonth["2027-03-01"] = period("2027-03-01", { entryCount: 3 });
    await expect(rosterService.save(editor(), input([cell({ shiftId: 8 })], { "2027-03-01": null }), { now: NOW })).rejects.toMatchObject({ code: "CONFLICT" });
    periodsByMonth["2027-03-01"] = period("2027-03-01", { entryCount: 0, status: "PUBLISHED" });
    await expect(rosterService.save(editor(), input([cell({ shiftId: 8 })], { "2027-03-01": null }), { now: NOW })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses a locked month, and a save that touches a locked and an open month writes nothing at all", async () => {
    const december = new Date("2027-12-15T06:00:00Z"); // November locked on 1 December 18:00 IST; December still open
    const changes = [cell({ date: "2027-11-29" }), cell({ date: "2027-12-02" })];
    const tokens = { "2027-11-01": "tok-2027-11-01", "2027-12-01": "tok-2027-12-01" };
    await expect(rosterService.save(editor(), input(changes, tokens), { now: december })).rejects.toMatchObject({ code: "FORBIDDEN", message: "This month is locked for attendance. Ask HR to correct it." });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(repo.deleteEntries).not.toHaveBeenCalled();
    expect(repo.insertHistory).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("saves a range across a year end as two periods with a token each", async () => {
    repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-01-01", to: "2028-12-31" }]);
    const result = await rosterService.save(editor(), input([cell({ date: "2027-12-30" }), cell({ date: "2028-01-02" })], { "2027-12-01": "tok-2027-12-01", "2028-01-01": "tok-2028-01-01" }), { now: new Date("2027-12-15T06:00:00Z") });
    expect(result.periods.map((p) => p.month)).toEqual(["2027-12-01", "2028-01-01"]);
    expect(result.saved).toBe(2);
  });

  it("refuses a missing token for a touched month", async () => {
    await expect(rosterService.save(editor(), input([cell()], {}), { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a duty code outside the department's approved list (also an inactive one, which the list leaves out)", async () => {
    await expect(rosterService.save(editor(), input([cell({ shiftId: 99 })]), { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "That duty code is not allowed for this department." });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
  });

  it("refuses a date on which the employee is not in this department (after a transfer)", async () => {
    repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-03-01", to: "2027-03-15" }]);
    await expect(rosterService.save(editor(), input([cell({ date: "2027-03-16" })]), { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(rosterService.save(editor(), input([cell({ date: "2027-03-15" })]), { now: NOW })).resolves.toMatchObject({ saved: 1 });
  });

  it("on a published month writes history: ADDED, CHANGED and CLEARED with old and new codes, all in one batch", async () => {
    periodsByMonth["2027-03-01"] = period("2027-03-01", { status: "PUBLISHED" });
    repo.getEntriesForCells.mockResolvedValue([
      { employmentId: 1, date: "2027-03-06", slotNo: 1, shiftId: 7, code: "M" },
      { employmentId: 1, date: "2027-03-07", slotNo: 1, shiftId: 7, code: "M" },
    ]);
    await rosterService.save(editor(), input([cell({ date: "2027-03-05", shiftId: 8 }), cell({ date: "2027-03-06", shiftId: 8 }), cell({ date: "2027-03-07", shiftId: null })]), { now: NOW });
    const [rows, batchId, userId, conn] = repo.insertHistory.mock.calls[0];
    expect(rows.map((r) => [r.date, r.kind, r.oldShiftId, r.newShiftId])).toEqual([
      ["2027-03-05", "ADDED", null, 8],
      ["2027-03-06", "CHANGED", 7, 8],
      ["2027-03-07", "CLEARED", 7, null],
    ]);
    expect(batchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(userId).toBe(10);
    expect(conn).toBe(TX);
  });

  it("can change a past day of a published, unlocked month (before the lock)", async () => {
    periodsByMonth["2027-03-01"] = period("2027-03-01", { status: "PUBLISHED" });
    await expect(rosterService.save(editor(), input([cell({ date: "2027-03-01" })]), { now: NOW })).resolves.toMatchObject({ saved: 1 });
    expect(repo.insertHistory).toHaveBeenCalledTimes(1);
  });

  it("refuses a user who can only view, and a user with no roster right, before touching the database", async () => {
    const viewer = makeActor({ permissions: [], scoped: { "HR.ROSTER.VIEW": { departmentIds: [30] } } });
    await expect(rosterService.save(viewer, input([cell()]), { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rosterService.save(makeActor({ permissions: ["DASHBOARD.VIEW"] }), input([cell()]), { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rosterService.save(null, input([cell()]), { now: NOW })).rejects.toBeTruthy();
    expect(repo.ensurePeriod).not.toHaveBeenCalled();
  });

  it("refuses an editor of another department", async () => {
    const other = makeActor({ permissions: [], scoped: { [EDIT]: { departmentIds: [31] } } });
    await expect(rosterService.save(other, input([cell()]), { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.ensurePeriod).not.toHaveBeenCalled();
  });

  it("refuses more than 2000 cells before anything else", async () => {
    const many = Array.from({ length: 2001 }, (_, i) => cell({ employmentId: i + 1 }));
    await expect(rosterService.save(editor(), input(many), { now: NOW })).rejects.toBeTruthy();
    expect(repo.getDepartment).not.toHaveBeenCalled();
  });
});
