import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(async () => null) }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({
  getDepartment: vi.fn(),
  listDepartments: vi.fn(),
  listPeople: vi.fn(),
  listApprovedShifts: vi.fn(),
  listHolidays: vi.fn(),
  listPeriods: vi.fn(),
  listAssignmentWindows: vi.fn(),
  listEntries: vi.fn(),
}));

const repo = await import("@/features/roster/repositories/rosterRepository");
const settings = await import("@/features/auth/repositories/appSettingsRepository");
const { rosterQueryService } = await import("@/features/roster/services/rosterQueryService");

const VIEW = "HR.ROSTER.VIEW";
const DEPARTMENT = { id: 30, organizationId: 3, organizationName: "Hospital", name: "Billing", hasChildren: false, isActive: true };
const MARCH = { departmentId: 30, mode: "month", month: "2027-03" };
const NOW = new Date("2027-03-10T06:00:00Z"); // March is open (locks on 1 April 18:00 IST)

const withRights = (...codes) => makeActor({ permissions: [], scoped: Object.fromEntries(codes.map((c) => [c, { departmentIds: [30] }])) });

beforeEach(() => {
  vi.clearAllMocks();
  settings.getSetting.mockResolvedValue(null);
  repo.getDepartment.mockResolvedValue(DEPARTMENT);
  repo.listDepartments.mockResolvedValue([DEPARTMENT]);
  repo.listPeople.mockResolvedValue({ rows: [{ employmentId: 1, empNo: "1001", fullName: "Anu Thomas" }], total: 1 });
  repo.listApprovedShifts.mockResolvedValue([{ id: 7, code: "M", name: "Morning", kind: "WORK", startTime: "08:00", endTime: "14:00" }]);
  repo.listHolidays.mockResolvedValue([{ date: "2027-03-10", name: "Holiday" }]);
  repo.listPeriods.mockResolvedValue([]);
  repo.listAssignmentWindows.mockResolvedValue([{ employmentId: 1, employeeId: 11, organizationId: 3, from: "2027-03-01", to: "2027-03-15" }]);
  repo.listEntries.mockResolvedValue([{ employmentId: 1, date: "2027-03-02", slotNo: 1, shiftId: 7, code: "M" }]);
});

authorizationCases({
  name: "rosterQueryService.getGrid (department 30)",
  right: VIEW,
  call: (actor) => rosterQueryService.getGrid(actor, MARCH, { now: NOW }),
  untouched: () => expect(repo.listPeople).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [30] }, notAllowed: { departmentIds: [31] } },
});

describe("rosterQueryService.listDepartments", () => {
  it("passes the VIEW scope to the repository so the list is scoped in SQL", async () => {
    const actor = withRights(VIEW);
    await rosterQueryService.listDepartments(actor);
    expect(repo.listDepartments).toHaveBeenCalledWith(1, { scope: expect.objectContaining({ departmentIds: [30], all: false }), user: actor });
  });
});

describe("rosterQueryService.getGrid", () => {
  it("returns 31 days for March with the holiday marked and weekdays 0-6", async () => {
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(grid.days).toHaveLength(31);
    expect(grid.days[9]).toEqual({ date: "2027-03-10", weekday: 3, holiday: "Holiday" });
    expect(grid.days[0].holiday).toBeNull();
    expect(grid.from).toBe("2027-03-01");
    expect(grid.to).toBe("2027-03-31");
  });

  it("returns 14 days for a range, and two periods across a year end", async () => {
    const grid = await rosterQueryService.getGrid(withRights(VIEW), { departmentId: 30, mode: "range", from: "2027-12-25", to: "2028-01-07" }, { now: NOW });
    expect(grid.days).toHaveLength(14);
    expect(grid.periods.map((p) => p.month)).toEqual(["2027-12-01", "2028-01-01"]);
  });

  it("marks cells outside the assignment as not assigned and carries the entry codes", async () => {
    const [row] = (await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW })).rows;
    expect(row).toMatchObject({ employmentId: 1, empNo: "1001", fullName: "Anu Thomas" });
    expect(row.assigned["2027-03-15"]).toBe(true);
    expect(row.assigned["2027-03-16"]).toBe(false);
    expect(row.cells["2027-03-02"]).toEqual({ shiftId: 7, code: "M" });
    expect(row.cells["2027-03-03"]).toBeUndefined();
  });

  it("never carries an Emp ID", async () => {
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(JSON.stringify(grid)).not.toMatch(/empId|emp_id/);
  });

  it("carries each approved duty code with its name and times, for the cell tooltips", async () => {
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(grid.shifts).toEqual([{ id: 7, code: "M", name: "Morning", kind: "WORK", startTime: "08:00", endTime: "14:00" }]);
  });

  it("an editor sees canEdit but not canPublish; a head sees both once the month is a draft", async () => {
    repo.listPeriods.mockResolvedValue([{ id: 5, month: "2027-03-01", status: "DRAFT", token: "t1", entryCount: 3, publishedAt: null }]);
    const incharge = await rosterQueryService.getGrid(withRights(VIEW, "HR.ROSTER.EDIT"), MARCH, { now: NOW });
    expect(incharge.periods[0]).toMatchObject({ status: "DRAFT", token: "t1", canEdit: true, canPublish: false, isLocked: false });
    const head = await rosterQueryService.getGrid(withRights(VIEW, "HR.ROSTER.EDIT", "HR.ROSTER.PUBLISH"), MARCH, { now: NOW });
    expect(head.periods[0]).toMatchObject({ canEdit: true, canPublish: true });
  });

  it("a viewer can neither edit nor publish; a published month cannot be published again", async () => {
    repo.listPeriods.mockResolvedValue([{ id: 5, month: "2027-03-01", status: "PUBLISHED", token: "t2", entryCount: 3, publishedAt: "2027-03-01T05:00:00.000Z" }]);
    const viewer = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(viewer.periods[0]).toMatchObject({ canEdit: false, canPublish: false, status: "PUBLISHED" });
    const head = await rosterQueryService.getGrid(withRights(VIEW, "HR.ROSTER.EDIT", "HR.ROSTER.PUBLISH"), MARCH, { now: NOW });
    expect(head.periods[0].canPublish).toBe(false);
    expect(head.periods[0].canEdit).toBe(true);
  });

  it("a month with no period row has status NONE and a null token", async () => {
    const grid = await rosterQueryService.getGrid(withRights(VIEW, "HR.ROSTER.EDIT"), MARCH, { now: NOW });
    expect(grid.periods[0]).toMatchObject({ status: "NONE", token: null, canEdit: true, canPublish: false });
  });

  it("after the lock nobody can edit or publish, and lockAt is the lock instant", async () => {
    repo.listPeriods.mockResolvedValue([{ id: 5, month: "2027-03-01", status: "DRAFT", token: "t1", entryCount: 3, publishedAt: null }]);
    const late = new Date("2027-04-01T12:30:00Z"); // 18:00 IST on 1 April
    const grid = await rosterQueryService.getGrid(withRights(VIEW, "HR.ROSTER.EDIT", "HR.ROSTER.PUBLISH"), MARCH, { now: late });
    expect(grid.periods[0]).toMatchObject({ isLocked: true, canEdit: false, canPublish: false, lockAt: "2027-04-01T12:30:00.000Z" });
  });

  it("uses the configured lock day and time", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ "hr.attendance_lock_day": "5", "hr.attendance_lock_time": "09:00" })[key] ?? null);
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(grid.periods[0].lockAt).toBe("2027-04-05T03:30:00.000Z");
  });

  it("falls back to day 1 at 18:00 when the settings are malformed", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ "hr.attendance_lock_day": "abc", "hr.attendance_lock_time": "25:99" })[key] ?? null);
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(grid.periods[0].lockAt).toBe("2027-04-01T12:30:00.000Z");
  });

  it("pages employees (offset from the page number) and caps the page size at 50", async () => {
    await rosterQueryService.getGrid(withRights(VIEW), { ...MARCH, page: 3, size: 20 }, { now: NOW });
    expect(repo.listPeople).toHaveBeenCalledWith(1, 30, "2027-03-01", "2027-03-31", { search: "", limit: 20, offset: 40 });
    await expect(rosterQueryService.getGrid(withRights(VIEW), { ...MARCH, size: 500 }, { now: NOW })).rejects.toBeTruthy();
  });

  it("asks the repository only for the page's employments, and for no entries when the page is empty", async () => {
    await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(repo.listEntries).toHaveBeenCalledWith(30, [1], "2027-03-01", "2027-03-31");
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    const empty = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(empty.rows).toEqual([]);
    expect(repo.listEntries).toHaveBeenLastCalledWith(30, [], "2027-03-01", "2027-03-31");
  });

  it("reports hasChildren so the screen can say only directly assigned staff are shown", async () => {
    repo.getDepartment.mockResolvedValue({ ...DEPARTMENT, hasChildren: true });
    const grid = await rosterQueryService.getGrid(withRights(VIEW), MARCH, { now: NOW });
    expect(grid.department.hasChildren).toBe(true);
  });

  it("refuses a range of 32 days before touching the database", async () => {
    await expect(rosterQueryService.getGrid(withRights(VIEW), { departmentId: 30, mode: "range", from: "2027-03-01", to: "2027-04-01" })).rejects.toBeTruthy();
    expect(repo.getDepartment).not.toHaveBeenCalled();
  });
});
