import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { errors } from "@/lib/errors";
import { clockOn } from "@/features/attendance/rules/day-status";

vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listPeople: vi.fn(), listScopedDepartments: vi.fn(), headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn() }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({ listHolidays: vi.fn(), listPublishedDaysForMany: vi.fn() }));
vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({ listApprovedLeaveCounts: vi.fn() }));
vi.mock("@/features/leave-application/services/leaveDayReadService", () => ({ leaveDayReadService: { listForMany: vi.fn() } }));
vi.mock("@/features/leave-application/services/leaveFollowUpAccess", () => ({ leaveFollowUpAccess: { visibleFor: vi.fn() } }));

const teamRepo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const rosterRepo = await import("@/features/roster/repositories/rosterRepository");
const leaveRepo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveDayReadService } = await import("@/features/leave-application/services/leaveDayReadService");
const { leaveFollowUpAccess } = await import("@/features/leave-application/services/leaveFollowUpAccess");
const { leaveCalendarService } = await import("@/features/leave-application/services/leaveCalendarService");

const NOW = clockOn("2027-03-20", "12:00");
const me = makeActor({ id: 10 });
const dept = (id, name, parentId, organizationId, organizationName, depth = 0) => ({ id, name, parentId, organizationId, organizationName, depth, headed: false });
const ORDERED = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital", 1), dept(4, "Billing", null, 3, "Hospital"), dept(7, "Anatomy", null, 5, "College")];
const hrVisible = () => ({ mode: "HR", campusId: 1, ordered: ORDERED, topIds: new Set([1, 4, 7]), withOrganizations: true });
const headVisible = () => ({ mode: "HEAD", campusId: 1, ordered: ORDERED.slice(0, 2), topIds: new Set([1]), withOrganizations: false });
const person = (employmentId, empNo, over = {}) => ({ employmentId, empNo, fullName: `Person ${empNo}`, organizationId: 3, startedOn: "2026-01-05", endedOn: null, departmentName: "Medicine", ...over });
// A leave day as the leave read gives it: with its type and codes, which the calendar must never pass on.
const leaveDay = (date, status, tenths = 10) => ({ date, tenths, status, typeCode: "SL", typeName: "Sick leave", attendanceCode: "SL", halfDayCode: "HSL", halfDayNoPunchCode: "HDSL" });
const rosterDay = (employmentId, date, kind) => ({ employmentId, date, kind, code: kind === "WORK" ? "D1" : "WO", name: "Shift", slotNo: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  leaveFollowUpAccess.visibleFor.mockResolvedValue(hrVisible());
  teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 4516)], total: 1 });
  leaveDayReadService.listForMany.mockResolvedValue(new Map());
  rosterRepo.listPublishedDaysForMany.mockResolvedValue([]);
  rosterRepo.listHolidays.mockResolvedValue([]);
  leaveRepo.listApprovedLeaveCounts.mockResolvedValue(new Map());
});

const get = (query = {}, monthText = "2027-03") => leaveCalendarService.getCalendar(me, query, monthText, { nowMs: NOW });
const cellsOf = async (employmentId = 1) => (await get()).people.find((p) => p.employmentId === employmentId).cells;

describe("the cells of a person", () => {
  it("approved leave is LEAVE, waiting leave is WAITING, half a day is marked half; nothing else of the leave is in the cell", async () => {
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[1, [leaveDay("2027-03-02", "APPROVED"), leaveDay("2027-03-03", "APPROVED", 5), leaveDay("2027-03-04", "PENDING"), leaveDay("2027-03-05", "PENDING", 5)]]]));
    const cells = await cellsOf();
    expect(cells["2027-03-02"]).toEqual({ kind: "LEAVE" });
    expect(cells["2027-03-03"]).toEqual({ kind: "LEAVE", half: true });
    expect(cells["2027-03-04"]).toEqual({ kind: "WAITING" });
    expect(cells["2027-03-05"]).toEqual({ kind: "WAITING", half: true });
  });

  it("NEVER carries the leave type, its code or any reason anywhere in the result", async () => {
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[1, [leaveDay("2027-03-02", "APPROVED"), leaveDay("2027-03-04", "PENDING", 5)]]]));
    leaveRepo.listApprovedLeaveCounts.mockResolvedValue(new Map([["2027-03-02", 10]]));
    const text = JSON.stringify(await get());
    expect(text).not.toMatch(/Sick|"SL"|HSL|HDSL|typeCode|typeName|attendanceCode|reason|chest/i);
  });

  it("a weekly off and another off day come from the published roster; a work shift is an empty cell", async () => {
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([rosterDay(1, "2027-03-07", "WEEKLY_OFF"), rosterDay(1, "2027-03-09", "OTHER_OFF"), rosterDay(1, "2027-03-10", "WORK")]);
    const cells = await cellsOf();
    expect(cells["2027-03-07"]).toEqual({ kind: "WEEK_OFF" });
    expect(cells["2027-03-09"]).toEqual({ kind: "OFF" });
    expect(cells["2027-03-10"]).toBeUndefined();
    expect(cells["2027-03-11"]).toBeUndefined(); // no roster, no holiday: nothing
  });

  it("a holiday shows where the roster has no entry for the day (with its name), not on a rostered work day", async () => {
    rosterRepo.listHolidays.mockResolvedValue([{ date: "2027-03-10", name: "Holi" }, { date: "2027-03-11", name: "Fest" }]);
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([rosterDay(1, "2027-03-11", "WORK")]);
    const cells = await cellsOf();
    expect(cells["2027-03-10"]).toEqual({ kind: "HOLIDAY", name: "Holi" });
    expect(cells["2027-03-11"]).toBeUndefined(); // the person is rostered to work that day
  });

  it("leave wins over a weekly off or a holiday on the same day", async () => {
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[1, [leaveDay("2027-03-07", "APPROVED"), leaveDay("2027-03-10", "APPROVED")]]]));
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([rosterDay(1, "2027-03-07", "WEEKLY_OFF")]);
    rosterRepo.listHolidays.mockResolvedValue([{ date: "2027-03-10", name: "Holi" }]);
    const cells = await cellsOf();
    expect(cells["2027-03-07"].kind).toBe("LEAVE");
    expect(cells["2027-03-10"].kind).toBe("LEAVE");
  });

  it("the days before the person joined and after they left are OUTSIDE, and nothing else shows on them", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 4516, { startedOn: "2027-03-29" }), person(2, 4517, { endedOn: "2027-03-02" })], total: 2 });
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[2, [leaveDay("2027-03-10", "APPROVED")]]]));
    const result = await get();
    const joiner = result.people.find((p) => p.employmentId === 1).cells;
    const leaver = result.people.find((p) => p.employmentId === 2).cells;
    expect(joiner["2027-03-28"]).toEqual({ kind: "OUTSIDE" });
    expect(joiner["2027-03-29"]).toBeUndefined();
    expect(leaver["2027-03-02"]).toBeUndefined();
    expect(leaver["2027-03-03"]).toEqual({ kind: "OUTSIDE" });
    expect(leaver["2027-03-10"]).toEqual({ kind: "OUTSIDE" }); // leave recorded after the person left is not shown
  });

  it("each person's holidays are those of their own organization", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 4516, { organizationId: 3 }), person(2, 4517, { organizationId: 5 })], total: 2 });
    rosterRepo.listHolidays.mockImplementation(async (campusId, organizationId) => (organizationId === 3 ? [{ date: "2027-03-10", name: "Holi" }] : []));
    const result = await get();
    expect(result.people[0].cells["2027-03-10"]).toMatchObject({ kind: "HOLIDAY" });
    expect(result.people[1].cells["2027-03-10"]).toBeUndefined();
  });
});

describe("the whole page, the day row and the reads", () => {
  it("lists every day of the month with its weekday, and today", async () => {
    const result = await get();
    expect(result.days).toHaveLength(31);
    expect(result.days[0]).toEqual({ date: "2027-03-01", weekday: 1 }); // a Monday
    expect(result.days[30]).toEqual({ date: "2027-03-31", weekday: 3 });
    expect(result.today).toBe("2027-03-20");
  });

  it("counts the approved leave of the whole selection (not only this page) per day, and leaves out days with none", async () => {
    leaveRepo.listApprovedLeaveCounts.mockResolvedValue(new Map([["2027-03-02", 25], ["2027-03-03", 5], ["2027-03-04", 0]]));
    const result = await get({ departmentId: 1 });
    expect(result.onLeavePerDay).toEqual({ "2027-03-02": "2.5", "2027-03-03": "0.5" });
    expect(leaveRepo.listApprovedLeaveCounts).toHaveBeenCalledWith([1, 2], "2027-03-01", "2027-03-31");
  });

  it("reads the leave, the roster and the holidays of the page ONCE each (holidays once per organization), never per person", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [person(1, 1), person(2, 2), person(3, 3, { organizationId: 5 })], total: 3 });
    await get();
    expect(leaveDayReadService.listForMany).toHaveBeenCalledTimes(1);
    expect(leaveDayReadService.listForMany).toHaveBeenCalledWith([1, 2, 3], "2027-03-01", "2027-03-31");
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledTimes(1);
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledWith([1, 2, 3], "2027-03-01", "2027-03-31");
    expect(rosterRepo.listHolidays).toHaveBeenCalledTimes(2);
  });

  it("pages 20 people at a time and keeps the search", async () => {
    await get({ page: 3, q: "ani" });
    expect(teamRepo.listPeople).toHaveBeenCalledWith(1, [1, 2, 4, 7], "2027-03-01", "2027-03-31", { search: "ani", limit: 20, offset: 40 });
  });

  it("an empty selection reads no roster and shows no one", async () => {
    teamRepo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    const result = await get();
    expect(result.people).toEqual([]);
    expect(rosterRepo.listPublishedDaysForMany).not.toHaveBeenCalled();
  });
});

describe("the month", () => {
  it("is this month by default and may be up to 12 months back or ahead, with the ends closed", async () => {
    expect((await get({}, "")).month).toBe("2027-03");
    expect(await get({}, "2026-03")).toMatchObject({ month: "2026-03", canGoBack: false, canGoForward: true, firstMonth: "2026-03", lastMonth: "2028-03" });
    expect(await get({}, "2028-03")).toMatchObject({ month: "2028-03", canGoBack: true, canGoForward: false });
    expect(await get({}, "2027-03")).toMatchObject({ previousMonth: "2027-02", nextMonth: "2027-04", canGoBack: true, canGoForward: true, current: "2027-03" });
  });

  it("refuses a month more than a year away, and text that is not a month, before anything is read", async () => {
    vi.clearAllMocks();
    for (const bad of ["2026-02", "2028-04", "March", "2027-3", "2027-13"]) await expect(get({}, bad), bad).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose a month within a year of today." });
    expect(leaveFollowUpAccess.visibleFor).not.toHaveBeenCalled();
    expect(teamRepo.listPeople).not.toHaveBeenCalled();
  });
});

describe("who may see which departments", () => {
  it("a head cannot choose a department outside theirs, nor an organization; nothing is read", async () => {
    leaveFollowUpAccess.visibleFor.mockResolvedValue(headVisible());
    await expect(get({ departmentId: 4 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(get({ organizationId: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(teamRepo.listPeople).not.toHaveBeenCalled();
    expect(leaveDayReadService.listForMany).not.toHaveBeenCalled();
  });

  it("a head's calendar covers their department and the ones below it only", async () => {
    leaveFollowUpAccess.visibleFor.mockResolvedValue(headVisible());
    const result = await get();
    expect(teamRepo.listPeople.mock.calls[0][1]).toEqual([1, 2]);
    expect(result).toMatchObject({ mode: "HEAD", organizations: [] });
  });

  it("HR may choose an organization and a department; someone who may not see the screen is refused", async () => {
    await get({ organizationId: 5 });
    expect(teamRepo.listPeople.mock.calls[0][1]).toEqual([7]);
    leaveFollowUpAccess.visibleFor.mockRejectedValue(errors.forbidden());
    await expect(get()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
