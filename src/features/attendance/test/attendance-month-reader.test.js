import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { clockOn } from "../rules/day-status";

vi.mock("@/features/roster/repositories/rosterRepository", () => ({ listHolidays: vi.fn(), listPublishedDaysForMany: vi.fn() }));
vi.mock("@/features/roster/services/rosterReadService", () => ({ rosterReadService: { getPublishedDays: vi.fn() } }));
vi.mock("@/features/attendance/repositories/myAttendanceRepository", () => ({ listPunches: vi.fn(), listPunchesForMany: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceRuleService", () => ({ attendanceRuleService: { resolveForOrganization: vi.fn() } }));
vi.mock("@/features/leave-application/services/leaveDayReadService", () => ({ leaveDayReadService: { listForMany: vi.fn() } }));
vi.mock("@/features/attendance-request/services/attendanceRequestReadService", () => ({ attendanceRequestReadService: { listForMany: vi.fn() } }));

const rosterRepo = await import("@/features/roster/repositories/rosterRepository");
const { rosterReadService } = await import("@/features/roster/services/rosterReadService");
const punchRepo = await import("@/features/attendance/repositories/myAttendanceRepository");
const { attendanceRuleService } = await import("@/features/attendance/services/attendanceRuleService");
const { leaveDayReadService } = await import("@/features/leave-application/services/leaveDayReadService");
const { attendanceRequestReadService } = await import("@/features/attendance-request/services/attendanceRequestReadService");
const { daysWithin, monthNavigation, readEmployeeMonth, readTeamDayRows, readTeamSummaries, resolveMonth } = await import("@/features/attendance/services/attendanceMonthReader");

const NOW = clockOn("2027-03-20", "12:00");
const SHIFT = { slotNo: 1, kind: "WORK", code: "D1", name: "Day shift", startTime: "09:00", endTime: "17:00", crossesMidnight: false, inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null };
const person = (employmentId, organizationId = 3, over = {}) => ({ employmentId, organizationId, startedOn: "2026-01-05", endedOn: null, ...over });
const bounds = () => resolveMonth("2027-03", NOW).bounds;
const rule = (over = {}) => ({ ...DEFAULT_RULE_VALUES, ruleId: 1, ruleCode: "DEFAULT", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  rosterRepo.listHolidays.mockResolvedValue([]);
  rosterRepo.listPublishedDaysForMany.mockResolvedValue([]);
  rosterReadService.getPublishedDays.mockResolvedValue([]);
  punchRepo.listPunches.mockResolvedValue([]);
  punchRepo.listPunchesForMany.mockResolvedValue([]);
  attendanceRuleService.resolveForOrganization.mockResolvedValue(rule());
  leaveDayReadService.listForMany.mockResolvedValue(new Map());
  attendanceRequestReadService.listForMany.mockResolvedValue(new Map());
});

describe("resolveMonth", () => {
  it("blank is the current India month, and a valid month gives its bounds", () => {
    expect(resolveMonth("", NOW)).toMatchObject({ current: "2027-03", bounds: { month: "2027-03", first: "2027-03-01", last: "2027-03-31" } });
    expect(resolveMonth(undefined, NOW).bounds.month).toBe("2027-03");
    expect(resolveMonth("2027-02", NOW).bounds.days).toHaveLength(28);
  });

  it("refuses a future month, a month before January 2020 and text that is not a month", () => {
    for (const bad of ["2027-04", "2019-12", "March", "2027-13", "2027-3"]) expect(() => resolveMonth(bad, NOW), bad).toThrow(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });
});

describe("monthNavigation / daysWithin", () => {
  it("previous and next, with the ends closed: January 2020 and the current month", () => {
    expect(monthNavigation("2027-03", "2027-03")).toEqual({ canGoBack: true, canGoForward: false, previousMonth: "2027-02", nextMonth: "2027-04" });
    expect(monthNavigation("2020-01", "2027-03")).toMatchObject({ canGoBack: false, canGoForward: true, previousMonth: "2019-12" });
    expect(monthNavigation("2027-01", "2027-03", "2027-01").canGoBack).toBe(false); // the month of joining
    expect(monthNavigation("2027-12", "2028-01").nextMonth).toBe("2028-01");
  });

  it("keeps only the days inside the employment", () => {
    expect(daysWithin(person(1, 3, { startedOn: "2027-03-29" }), bounds())).toEqual(["2027-03-29", "2027-03-30", "2027-03-31"]);
    expect(daysWithin(person(1, 3, { endedOn: "2027-03-02" }), bounds())).toEqual(["2027-03-01", "2027-03-02"]);
    expect(daysWithin(person(1, 3, { startedOn: "2027-04-01" }), bounds())).toEqual([]);
  });
});

describe("readEmployeeMonth", () => {
  it("a month outside the employment reads nothing", async () => {
    const result = await readEmployeeMonth({ campusId: 1, header: person(1, 3, { startedOn: "2027-04-01" }), bounds: bounds(), nowMs: NOW });
    expect(result).toEqual({ outsideEmployment: true, rule: null, rows: [], summary: null, hasPunches: false });
    expect(punchRepo.listPunches).not.toHaveBeenCalled();
  });

  it("builds the rows and the summary from the published days, the holidays, the punches and the rule of the organization", async () => {
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-03" }]);
    punchRepo.listPunches.mockResolvedValue([{ punchedAtMs: clockOn("2027-03-03", "09:12"), deviceAlias: null, deviceArea: null }, { punchedAtMs: clockOn("2027-03-03", "17:00"), deviceAlias: null, deviceArea: null }]);
    const result = await readEmployeeMonth({ campusId: 1, header: person(500), bounds: bounds(), nowMs: NOW });
    expect(attendanceRuleService.resolveForOrganization).toHaveBeenCalledWith(1, 3);
    expect(rosterReadService.getPublishedDays).toHaveBeenCalledWith(500, "2027-03-01", "2027-03-31");
    expect(result).toMatchObject({ outsideEmployment: false, hasPunches: true, rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 } });
    expect(result.rows).toHaveLength(31);
    expect(result.summary).toMatchObject({ present: 1, graceUsed: 12 });
  });
});

const leaveDay = (date, patch = {}) => ({ date, tenths: 10, status: "APPROVED", typeCode: "CL", typeName: "Casual", attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL", ...patch });

describe("leave on the month", () => {
  it("reads the employee's leave once, for the month, and shows an approved day with its code and a waiting day as a note", async () => {
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-03" }, { ...SHIFT, date: "2027-03-04" }]);
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[500, [leaveDay("2027-03-03"), leaveDay("2027-03-04", { status: "PENDING" })]]]));
    const result = await readEmployeeMonth({ campusId: 1, header: person(500), bounds: bounds(), nowMs: NOW });
    expect(leaveDayReadService.listForMany).toHaveBeenCalledTimes(1);
    expect(leaveDayReadService.listForMany).toHaveBeenCalledWith([500], "2027-03-01", "2027-03-31");
    expect(result.rows[2]).toMatchObject({ date: "2027-03-03", status: "ON_LEAVE", statusCode: "CL" });
    expect(result.rows[3]).toMatchObject({ date: "2027-03-04", status: "ABSENT", statusCode: "A", waitingLeave: true });
    expect(result.summary).toMatchObject({ leaveTenths: 10, leaveDays: "1.0" });
  });

  it("a person with no leave reads as before", async () => {
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-03" }]);
    const result = await readEmployeeMonth({ campusId: 1, header: person(500), bounds: bounds(), nowMs: NOW });
    expect(result.rows[2]).toMatchObject({ status: "ABSENT", statusCode: "UA", leave: null });
    expect(result.summary).toMatchObject({ leaveTenths: 0, unauthorised: expect.any(Number) });
  });

  it("a team page reads the leave of everybody with ONE call and gives each person only their own days", async () => {
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([{ ...SHIFT, employmentId: 1, date: "2027-03-03" }, { ...SHIFT, employmentId: 2, date: "2027-03-03" }]);
    leaveDayReadService.listForMany.mockResolvedValue(new Map([[1, [leaveDay("2027-03-03")]]]));
    const result = await readTeamSummaries({ campusId: 1, people: [person(1), person(2)], bounds: bounds(), nowMs: NOW });
    expect(leaveDayReadService.listForMany).toHaveBeenCalledTimes(1);
    expect(leaveDayReadService.listForMany).toHaveBeenCalledWith([1, 2], "2027-03-01", "2027-03-31");
    expect(result.get(1)).toMatchObject({ leaveTenths: 10, leaveDays: "1.0", absent: 0 });
    expect(result.get(2)).toMatchObject({ leaveTenths: 0, absent: 1, unauthorised: 1 });
  });

  it("a failing leave read fails the page instead of showing leave days as absences", async () => {
    leaveDayReadService.listForMany.mockRejectedValue(new Error("leave read failed"));
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-03" }]);
    await expect(readEmployeeMonth({ campusId: 1, header: person(500), bounds: bounds(), nowMs: NOW })).rejects.toThrow("leave read failed");
    await expect(readTeamSummaries({ campusId: 1, people: [person(1)], bounds: bounds(), nowMs: NOW })).rejects.toThrow("leave read failed");
  });
});

describe("readTeamSummaries", () => {
  it("reads the roster and the punches of the whole page with ONE query each, not one per person", async () => {
    await readTeamSummaries({ campusId: 1, people: [person(1), person(2), person(3)], bounds: bounds(), nowMs: NOW });
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledTimes(1);
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledWith([1, 2, 3], "2027-03-01", "2027-03-31");
    expect(punchRepo.listPunchesForMany).toHaveBeenCalledTimes(1);
    expect(rosterReadService.getPublishedDays).not.toHaveBeenCalled();
    expect(punchRepo.listPunches).not.toHaveBeenCalled();
  });

  it("looks up the holidays and the rule once per organization, however many people", async () => {
    await readTeamSummaries({ campusId: 1, people: [person(1, 3), person(2, 3), person(3, 4)], bounds: bounds(), nowMs: NOW });
    expect(rosterRepo.listHolidays).toHaveBeenCalledTimes(2);
    expect(attendanceRuleService.resolveForOrganization).toHaveBeenCalledTimes(2);
    expect(attendanceRuleService.resolveForOrganization).toHaveBeenCalledWith(1, 3);
    expect(attendanceRuleService.resolveForOrganization).toHaveBeenCalledWith(1, 4);
  });

  it("gives each person their own summary: the roster and the punches are matched by employment", async () => {
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([{ ...SHIFT, employmentId: 1, date: "2027-03-03" }, { ...SHIFT, employmentId: 2, date: "2027-03-03" }]);
    punchRepo.listPunchesForMany.mockResolvedValue([
      { employmentId: 1, punchedAtMs: clockOn("2027-03-03", "09:12"), deviceAlias: null, deviceArea: null },
      { employmentId: 1, punchedAtMs: clockOn("2027-03-03", "17:00"), deviceAlias: null, deviceArea: null },
      { employmentId: 2, punchedAtMs: clockOn("2027-03-03", "09:40"), deviceAlias: null, deviceArea: null },
      { employmentId: 2, punchedAtMs: clockOn("2027-03-03", "17:00"), deviceAlias: null, deviceArea: null },
    ]);
    const result = await readTeamSummaries({ campusId: 1, people: [person(1), person(2)], bounds: bounds(), nowMs: NOW });
    expect(result.get(1)).toMatchObject({ present: 1, lateWithinGrace: 1, lateWithoutReason: 0, graceUsed: 12 });
    expect(result.get(2)).toMatchObject({ present: 1, lateWithinGrace: 0, lateWithoutReason: 1, graceUsed: 0 });
  });

  it("a person employed only outside the month gets null and is not read; if nobody is in the month, nothing is read at all", async () => {
    const outside = person(9, 3, { startedOn: "2027-04-01" });
    const mixed = await readTeamSummaries({ campusId: 1, people: [person(1), outside], bounds: bounds(), nowMs: NOW });
    expect(mixed.get(9)).toBeNull();
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledWith([1], "2027-03-01", "2027-03-31");
    vi.clearAllMocks();
    const none = await readTeamSummaries({ campusId: 1, people: [outside], bounds: bounds(), nowMs: NOW });
    expect(none.get(9)).toBeNull();
    expect(rosterRepo.listPublishedDaysForMany).not.toHaveBeenCalled();
    expect(punchRepo.listPunchesForMany).not.toHaveBeenCalled();
  });

  it("an empty page reads nothing", async () => {
    expect((await readTeamSummaries({ campusId: 1, people: [], bounds: bounds(), nowMs: NOW })).size).toBe(0);
    expect(rosterRepo.listPublishedDaysForMany).not.toHaveBeenCalled();
  });

  it("each organization's own rule applies to its people (a stricter daily limit makes the same 20-minute late count)", async () => {
    attendanceRuleService.resolveForOrganization.mockImplementation(async (_campus, org) => (org === 4 ? rule({ lateGraceDayMinutes: 10 }) : rule()));
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([{ ...SHIFT, employmentId: 1, date: "2027-03-03" }, { ...SHIFT, employmentId: 2, date: "2027-03-03" }]);
    const punches = (employmentId) => [
      { employmentId, punchedAtMs: clockOn("2027-03-03", "09:20"), deviceAlias: null, deviceArea: null },
      { employmentId, punchedAtMs: clockOn("2027-03-03", "17:00"), deviceAlias: null, deviceArea: null },
    ];
    punchRepo.listPunchesForMany.mockResolvedValue([...punches(1), ...punches(2)]);
    const result = await readTeamSummaries({ campusId: 1, people: [person(1, 3), person(2, 4)], bounds: bounds(), nowMs: NOW });
    expect(result.get(1)).toMatchObject({ lateWithinGrace: 1, lateWithoutReason: 0, graceDayLimit: 30 });
    expect(result.get(2)).toMatchObject({ lateWithinGrace: 0, lateWithoutReason: 1, graceDayLimit: 10 });
  });
});

describe("readTeamDayRows", () => {
  it("gives each person the same rows and summary as readEmployeeMonth would, with ONE roster, punch and leave read for the page", async () => {
    rosterRepo.listPublishedDaysForMany.mockResolvedValue([{ ...SHIFT, employmentId: 1, date: "2027-03-03" }, { ...SHIFT, employmentId: 2, date: "2027-03-03" }]);
    punchRepo.listPunchesForMany.mockResolvedValue([
      { employmentId: 1, punchedAtMs: clockOn("2027-03-03", "09:12"), deviceAlias: null, deviceArea: null },
      { employmentId: 1, punchedAtMs: clockOn("2027-03-03", "17:00"), deviceAlias: null, deviceArea: null },
    ]);
    const page = await readTeamDayRows({ campusId: 1, people: [person(1), person(2)], bounds: bounds(), nowMs: NOW });
    expect(rosterRepo.listPublishedDaysForMany).toHaveBeenCalledTimes(1);
    expect(punchRepo.listPunchesForMany).toHaveBeenCalledTimes(1);
    expect(leaveDayReadService.listForMany).toHaveBeenCalledTimes(1);
    const day = (employmentId) => page.get(employmentId).rows.find((r) => r.date === "2027-03-03");
    expect(day(1)).toMatchObject({ status: "PRESENT_LATE_GRACE", statusCode: "P" });
    expect(day(2)).toMatchObject({ status: "ABSENT", statusCode: "UA" }); // no punch, long past
    expect(page.get(1).summary).toMatchObject({ present: 1, absent: 0 });
    expect(page.get(2).summary).toMatchObject({ present: 0, absent: 1, unauthorised: 1 });

    // the single-person reader reads the same month into the same rows
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-03" }]);
    punchRepo.listPunches.mockResolvedValue([]);
    const single = await readEmployeeMonth({ campusId: 1, header: person(2), bounds: bounds(), nowMs: NOW });
    expect(single.rows).toEqual(page.get(2).rows);
    expect(single.summary).toEqual(page.get(2).summary);
  });

  it("a person employed only outside the month is null, and readTeamSummaries gives exactly the summary of each person's rows", async () => {
    const people = [person(1), person(2, 3, { startedOn: "2027-04-10" })];
    const page = await readTeamDayRows({ campusId: 1, people, bounds: bounds(), nowMs: NOW });
    expect(page.get(2)).toBeNull();
    const summaries = await readTeamSummaries({ campusId: 1, people, bounds: bounds(), nowMs: NOW });
    expect(summaries.get(2)).toBeNull();
    expect(summaries.get(1)).toEqual(page.get(1).summary);
  });

  it("passes the payroll punch cut-off to the punch read only when one is given", async () => {
    await readTeamDayRows({ campusId: 1, people: [person(1)], bounds: bounds(), nowMs: NOW });
    expect(punchRepo.listPunchesForMany.mock.calls[0]).toHaveLength(3);
    await readTeamDayRows({ campusId: 1, people: [person(1)], bounds: bounds(), nowMs: NOW, punchesReceivedBy: "2027-04-02 05:30:00.999" });
    expect(punchRepo.listPunchesForMany.mock.calls[1][4]).toBe("2027-04-02 05:30:00.999");
  });

  it("an empty page reads nothing", async () => {
    expect(await readTeamDayRows({ campusId: 1, people: [], bounds: bounds(), nowMs: NOW })).toEqual(new Map());
    expect(rosterRepo.listPublishedDaysForMany).not.toHaveBeenCalled();
  });
});
