import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { DEFAULT_RULE_VALUES } from "../constants/attendance-rule-constants";
import { clockOn } from "../rules/day-status";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn() }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({ listHolidays: vi.fn() }));
vi.mock("@/features/roster/services/rosterReadService", () => ({ rosterReadService: { getPublishedDays: vi.fn() } }));
vi.mock("@/features/attendance/repositories/myAttendanceRepository", () => ({ getEmploymentHeader: vi.fn(), listPunches: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceRuleService", () => ({ attendanceRuleService: { resolveForOrganization: vi.fn() } }));
vi.mock("@/features/leave-application/services/leaveDayReadService", () => ({ leaveDayReadService: { listForMany: vi.fn() } }));
vi.mock("@/features/attendance-request/services/attendanceRequestReadService", () => ({ attendanceRequestReadService: { listForMany: vi.fn() } }));

const employmentRepo = await import("@/features/employee/repositories/employmentRepository");
const rosterRepo = await import("@/features/roster/repositories/rosterRepository");
const { rosterReadService } = await import("@/features/roster/services/rosterReadService");
const repo = await import("@/features/attendance/repositories/myAttendanceRepository");
const { attendanceRuleService } = await import("@/features/attendance/services/attendanceRuleService");
const { leaveDayReadService } = await import("@/features/leave-application/services/leaveDayReadService");
const { attendanceRequestReadService } = await import("@/features/attendance-request/services/attendanceRequestReadService");
const { myAttendanceService } = await import("@/features/attendance/services/myAttendanceService");

const RIGHT = "HR.MYATTEND.ACCESS";
const NOW = clockOn("2027-03-20", "12:00");
const me = (over = {}) => ({ ...makeActor({ permissions: [RIGHT] }), personId: 77, ...over });
const header = (over = {}) => ({ employmentId: 500, campusId: 1, empNo: "E1001", fullName: "A Nurse", organizationId: 3, startedOn: "2026-01-05", endedOn: null, ...over });
const SHIFT = { date: "2027-03-03", slotNo: 1, kind: "WORK", code: "D1", name: "Day shift", startTime: "09:00", endTime: "17:00", crossesMidnight: false, inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null };

beforeEach(() => {
  vi.clearAllMocks();
  employmentRepo.findLatestEmployment.mockResolvedValue({ id: 500, ended_on: null });
  repo.getEmploymentHeader.mockResolvedValue(header());
  repo.listPunches.mockResolvedValue([
    { punchedAtMs: clockOn("2027-03-03", "09:12"), deviceAlias: "Main gate", deviceArea: null, verifyType: 15 },
    { punchedAtMs: clockOn("2027-03-03", "17:02"), deviceAlias: "Main gate", deviceArea: null, verifyType: 15 },
  ]);
  rosterReadService.getPublishedDays.mockResolvedValue([SHIFT]);
  rosterRepo.listHolidays.mockResolvedValue([]);
  attendanceRuleService.resolveForOrganization.mockResolvedValue({ ...DEFAULT_RULE_VALUES, ruleId: 1, ruleCode: "DEFAULT" });
  leaveDayReadService.listForMany.mockResolvedValue(new Map());
  attendanceRequestReadService.listForMany.mockResolvedValue(new Map());
});

authorizationCases({
  name: "myAttendanceService.getMonth",
  right: RIGHT,
  call: (actor) => myAttendanceService.getMonth(actor, "2027-03", { nowMs: NOW }),
  untouched: () => {
    expect(employmentRepo.findLatestEmployment).not.toHaveBeenCalled();
    expect(repo.listPunches).not.toHaveBeenCalled();
  },
});

describe("myAttendanceService.getMonth", () => {
  it("builds the month of the signed-in person: header, rule, rows and the summary from the engine", async () => {
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(result).toMatchObject({
      state: "OK",
      month: "2027-03",
      employee: { empNo: "E1001", fullName: "A Nurse" },
      rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 },
      hasPunches: true,
      outsideEmployment: false,
      canGoBack: true,
      canGoForward: false, // 2027-03 is the current month (NOW is 20 March 2027)
      previousMonth: "2027-02",
      nextMonth: "2027-04",
    });
    expect(result.rows).toHaveLength(31);
    expect(result.rows[2]).toMatchObject({ date: "2027-03-03", status: "PRESENT_LATE_GRACE", inText: "09:12", outText: "17:02" });
    expect(result.summary).toMatchObject({ present: 1, lateWithinGrace: 1, graceUsed: 12, graceMonthLimit: 90 });
  });

  it("never shows or returns the internal Emp ID, only the Emp No", async () => {
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(JSON.stringify(result)).not.toMatch(/empId|emp_id/);
  });

  it("the employment comes from the login's person; an id in the call is ignored", async () => {
    await myAttendanceService.getMonth(me({ personId: 77 }), "2027-03", { nowMs: NOW, employmentId: 999, personId: 1, empNo: "E9999" });
    expect(employmentRepo.findLatestEmployment).toHaveBeenCalledWith(77);
    expect(repo.getEmploymentHeader).toHaveBeenCalledWith(500);
    expect(rosterReadService.getPublishedDays).toHaveBeenCalledWith(500, "2027-03-01", "2027-03-31");
    expect(repo.listPunches.mock.calls[0][0]).toBe(500);
  });

  it("asks for the published roster only, the holidays of the employee's organization and the rule of that organization", async () => {
    await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(rosterRepo.listHolidays).toHaveBeenCalledWith(1, 3, "2027-03-01", "2027-03-31");
    expect(attendanceRuleService.resolveForOrganization).toHaveBeenCalledWith(1, 3);
  });

  it("reads punches from 12 hours before the month to 12 hours after its last India day, as UTC text", async () => {
    await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    const [, from, to] = repo.listPunches.mock.calls[0];
    expect(from).toBe("2027-02-28 06:30:00.000"); // 2027-03-01 00:00 IST = 28 Feb 18:30 UTC, less 12 h
    expect(to).toBe("2027-04-01 06:30:00.000"); // 2027-04-01 00:00 IST = 31 Mar 18:30 UTC, plus 12 h = 1 Apr 06:30 UTC
  });

  it("a login with no linked person gets NOT_LINKED and nothing is read", async () => {
    const result = await myAttendanceService.getMonth(me({ personId: null }), "2027-03", { nowMs: NOW });
    expect(result).toEqual({ state: "NOT_LINKED", month: "2027-03" });
    expect(employmentRepo.findLatestEmployment).not.toHaveBeenCalled();
  });

  it("a person with no employment gets NO_EMPLOYMENT", async () => {
    employmentRepo.findLatestEmployment.mockResolvedValue(null);
    expect(await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW })).toEqual({ state: "NO_EMPLOYMENT", month: "2027-03" });
    expect(repo.listPunches).not.toHaveBeenCalled();
  });

  it("an employment of another campus is not shown", async () => {
    repo.getEmploymentHeader.mockResolvedValue(header({ campusId: 2 }));
    expect((await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW })).state).toBe("NO_EMPLOYMENT");
    expect(repo.listPunches).not.toHaveBeenCalled();
  });

  it("gives the days before joining an NJ row and the days after leaving an RD row, and counts only the days inside the employment", async () => {
    repo.getEmploymentHeader.mockResolvedValue(header({ startedOn: "2027-03-10", endedOn: "2027-03-20" }));
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(result.rows).toHaveLength(31);
    expect(result.rows.slice(0, 9).every((r) => r.statusCode === "NJ")).toBe(true);
    expect(result.rows[9]).toMatchObject({ date: "2027-03-10" });
    expect(result.rows[9].statusCode).not.toMatch(/^(NJ|RD)$/);
    expect(result.rows.slice(20).every((r) => r.statusCode === "RD")).toBe(true);
    expect(result.summary.absent).toBe(0);
  });

  it("a month entirely outside the employment shows no rows and reads nothing else", async () => {
    repo.getEmploymentHeader.mockResolvedValue(header({ startedOn: "2027-03-10" }));
    const result = await myAttendanceService.getMonth(me(), "2027-02", { nowMs: NOW });
    expect(result).toMatchObject({ state: "OK", outsideEmployment: true, rows: [], summary: null, canGoBack: false });
    expect(repo.listPunches).not.toHaveBeenCalled();
  });

  it("with no month given it shows the current India month", async () => {
    const result = await myAttendanceService.getMonth(me(), undefined, { nowMs: NOW });
    expect(result.month).toBe("2027-03");
    expect(result.canGoForward).toBe(false);
    expect((await myAttendanceService.getMonth(me(), "", { nowMs: NOW })).month).toBe("2027-03");
  });

  it("the current month: every day after today is upcoming, rostered or not", async () => {
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(result.rows.find((r) => r.date === "2027-03-25").status).toBe("FUTURE");
    rosterReadService.getPublishedDays.mockResolvedValue([{ ...SHIFT, date: "2027-03-25" }]);
    const again = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(again.rows.find((r) => r.date === "2027-03-25").status).toBe("FUTURE");
  });

  it("refuses a month in the future, one before 2020 and text that is not a month", async () => {
    for (const bad of ["2027-04", "2019-12", "March", "2027-13"]) {
      await expect(myAttendanceService.getMonth(me(), bad, { nowMs: NOW }), bad).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(employmentRepo.findLatestEmployment).not.toHaveBeenCalled();
  });

  it("a holiday with no roster entry reads as a holiday; with a work entry it reads as the work day", async () => {
    rosterRepo.listHolidays.mockResolvedValue([{ date: "2027-03-03", name: "Holiday X" }, { date: "2027-03-08", name: "Holiday Y" }]);
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(result.rows.find((r) => r.date === "2027-03-08")).toMatchObject({ status: "HOLIDAY", holiday: "Holiday Y" });
    expect(result.rows.find((r) => r.date === "2027-03-03")).toMatchObject({ planKind: "WORK", holiday: "Holiday X" });
  });

  it("no punches at all: hasPunches is false and the duty days past are absent", async () => {
    repo.listPunches.mockResolvedValue([]);
    const result = await myAttendanceService.getMonth(me(), "2027-03", { nowMs: NOW });
    expect(result.hasPunches).toBe(false);
    expect(result.rows[2].status).toBe("ABSENT");
  });
});
