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
  listPeopleAll: vi.fn(),
  listApprovedShifts: vi.fn(),
  listAssignmentWindows: vi.fn(),
  listEntriesForCopy: vi.fn(),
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
const NOW = new Date("2027-03-10T06:00:00Z");
const editor = () => makeActor({ id: 10, permissions: [], scoped: { [EDIT]: { departmentIds: [30] } } });
const INPUT = { departmentId: 30, month: "2027-03-01", dryRun: false };

// February 2027 for employment 1: duty code 7 every day.
const february = Array.from({ length: 28 }, (_, i) => ({ employmentId: 1, date: `2027-02-${String(i + 1).padStart(2, "0")}`, slotNo: 1, shiftId: 7, code: "M" }));
const PERIOD = { id: 300, month: "2027-03-01", status: "DRAFT", token: "tok-1", entryCount: 0, publishedAt: null };

function setSource(feb = february, march = []) {
  repo.listEntriesForCopy.mockImplementation(async (_dept, from) => (from.startsWith("2027-02") ? feb : march));
}

beforeEach(() => {
  vi.clearAllMocks();
  repo.getDepartment.mockResolvedValue(DEPARTMENT);
  repo.listPeopleAll.mockResolvedValue([{ employmentId: 1, empNo: "1001", fullName: "Anu" }]);
  repo.listApprovedShifts.mockResolvedValue([{ id: 7 }]);
  repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-03-01", to: "2027-03-31" }]);
  repo.ensurePeriod.mockResolvedValue(300);
  repo.getPeriodForUpdate.mockResolvedValue(PERIOD);
  repo.getEntriesForCells.mockResolvedValue([]);
  repo.refreshPeriod.mockResolvedValue({ entryCount: 31, token: "tok-2" });
  setSource();
});

describe("rosterService.copyPreviousMonth", () => {
  it("a dry run counts the cells and writes nothing, not even a period", async () => {
    const result = await rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: NOW });
    expect(result).toEqual({ sourceMonth: "2027-02-01", filled: 31, skipped: { alreadyFilled: 0, notInDepartment: 0, shiftNotAllowed: 0, noSource: 0 }, token: null });
    expect(repo.ensurePeriod).not.toHaveBeenCalled();
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a real run writes the empty cells with source COPY inside the transaction, refreshes the token and audits once", async () => {
    const result = await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    expect(repo.upsertEntries).toHaveBeenCalledTimes(1);
    const [rows, userId, conn] = repo.upsertEntries.mock.calls[0];
    expect(rows).toHaveLength(31);
    expect(rows[0]).toEqual(expect.objectContaining({ employmentId: 1, employeeId: 11, organizationId: 3, departmentId: 30, periodId: 300, shiftId: 7, source: "COPY", slotNo: 1 }));
    expect(rows.every((r) => r.date.startsWith("2027-03-"))).toBe(true);
    expect(userId).toBe(10);
    expect(conn).toBe(TX);
    expect(repo.insertHistory).not.toHaveBeenCalled(); // the month is a draft
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "ROSTER_COPIED", newValues: { filled: 31, month: "2027-03-01", sourceMonth: "2027-02-01" } });
    expect(result).toMatchObject({ sourceMonth: "2027-02-01", filled: 31, token: "tok-2" });
  });

  it("never overwrites a filled cell: those are counted as already filled", async () => {
    setSource(february, [{ employmentId: 1, date: "2027-03-05", slotNo: 1, shiftId: 7, code: "M" }]);
    repo.getEntriesForCells.mockResolvedValue([{ employmentId: 1, date: "2027-03-05", slotNo: 1, shiftId: 7, code: "M" }]);
    const result = await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    expect(result.filled).toBe(30);
    expect(result.skipped.alreadyFilled).toBe(1);
    expect(repo.upsertEntries.mock.calls[0][0].find((r) => r.date === "2027-03-05")).toBeUndefined();
  });

  it("counts a source duty code that is no longer approved, and an employee not in the department that day", async () => {
    repo.listApprovedShifts.mockResolvedValue([{ id: 99 }]);
    const gone = await rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: NOW });
    expect(gone).toMatchObject({ filled: 0, skipped: { shiftNotAllowed: 31 } });
    repo.listApprovedShifts.mockResolvedValue([{ id: 7 }]);
    repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-03-16", to: "2027-03-31" }]);
    const moved = await rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: NOW });
    expect(moved).toMatchObject({ filled: 16, skipped: { notInDepartment: 15 } });
  });

  it("day 29-31 are filled from two steps back (29 March from 1 February)", async () => {
    setSource([{ employmentId: 1, date: "2027-02-01", slotNo: 1, shiftId: 7, code: "M" }]);
    const result = await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    const dates = repo.upsertEntries.mock.calls[0][0].map((r) => r.date);
    expect(dates).toContain("2027-03-29");
    expect(dates).toContain("2027-03-01");
    expect(result.skipped.noSource).toBe(31 - dates.length);
  });

  it("an employee with nothing in the source month fills 0 and raises no error; an empty source writes nothing", async () => {
    setSource([]);
    const result = await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    expect(result).toMatchObject({ filled: 0, skipped: { noSource: 31 } });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("into a published, unlocked month writes ADDED history rows", async () => {
    repo.getPeriodForUpdate.mockResolvedValue({ ...PERIOD, status: "PUBLISHED" });
    await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    const [rows] = repo.insertHistory.mock.calls[0];
    expect(rows).toHaveLength(31);
    expect(rows.every((r) => r.kind === "ADDED" && r.oldShiftId === null && r.newShiftId === 7)).toBe(true);
  });

  it("refuses a locked target month (also on a dry run), and a user without the edit right", async () => {
    const later = new Date("2027-04-02T00:00:00Z");
    await expect(rosterService.copyPreviousMonth(editor(), INPUT, { now: later })).rejects.toMatchObject({ code: "FORBIDDEN", message: "This month is locked for attendance. Ask HR to correct it." });
    await expect(rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: later })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const viewer = makeActor({ permissions: [], scoped: { "HR.ROSTER.VIEW": { departmentIds: [30] } } });
    await expect(rosterService.copyPreviousMonth(viewer, INPUT, { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.upsertEntries).not.toHaveBeenCalled();
  });

  it("refuses a copy that would write more than 20,000 cells", async () => {
    const people = Array.from({ length: 700 }, (_, i) => ({ employmentId: i + 1, empNo: String(i + 1), fullName: `P${i + 1}` }));
    repo.listPeopleAll.mockResolvedValue(people);
    repo.listAssignmentWindows.mockResolvedValue(people.map((p) => ({ employmentId: p.employmentId, employeeId: p.employmentId, organizationId: 3, from: "2027-03-01", to: "2027-03-31" })));
    setSource(people.flatMap((p) => february.map((e) => ({ ...e, employmentId: p.employmentId }))));
    await expect(rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Too many cells to copy at once." });
  });

  it("a second copy over the first result fills nothing and reports those cells as already filled", async () => {
    const first = await rosterService.copyPreviousMonth(editor(), { ...INPUT, dryRun: true }, { now: NOW });
    const march = february.slice(0, 28).map((e) => ({ ...e, date: e.date.replace("2027-02", "2027-03") })).concat([
      { employmentId: 1, date: "2027-03-29", slotNo: 1, shiftId: 7, code: "M" },
      { employmentId: 1, date: "2027-03-30", slotNo: 1, shiftId: 7, code: "M" },
      { employmentId: 1, date: "2027-03-31", slotNo: 1, shiftId: 7, code: "M" },
    ]);
    setSource(february, march);
    repo.getEntriesForCells.mockResolvedValue(march);
    const second = await rosterService.copyPreviousMonth(editor(), INPUT, { now: NOW });
    expect(second.filled).toBe(0);
    expect(second.skipped.alreadyFilled).toBe(first.filled);
  });
});
