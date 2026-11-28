import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { clockOn } from "../rules/day-status";

vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn(), listPeople: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceMonthReader", async () => {
  const actual = await vi.importActual("@/features/attendance/services/attendanceMonthReader");
  return { ...actual, readTeamSummaries: vi.fn(), readEmployeeMonth: vi.fn() };
});

const repo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const reader = await import("@/features/attendance/services/attendanceMonthReader");
const { teamAttendanceService } = await import("@/features/attendance/services/teamAttendanceService");

const NOW = clockOn("2027-03-20", "12:00");
const actor = makeActor({ id: 10, permissions: [] }); // no role right at all: a head needs none
const dep = (id, name, parentId = null) => ({ id, name, parentId, organizationId: 3, organizationName: "Hospital", depth: 0 });
const TREE = [dep(1, "Medicine"), dep(2, "Ward A", 1), dep(3, "ICU", 2), dep(4, "Pharmacy", 1), dep(9, "Billing")];
const person = (employmentId, empNo) => ({ employmentId, empNo, fullName: `Person ${empNo}`, organizationId: 3, startedOn: "2026-01-05", endedOn: null, departmentName: "Medicine" });
const SUMMARY = { present: 10, lateWithinGrace: 1, lateWithoutReason: 0, earlyGoing: 0, missedPunch: 0, absent: 0, workedOnOff: 0, graceUsed: 12, graceMonthLimit: 90, deductionDays: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  repo.headedDepartmentIds.mockResolvedValue([1, 9]);
  repo.listDepartmentTree.mockResolvedValue(TREE);
  repo.listPeople.mockResolvedValue({ rows: [person(500, "E1001"), person(501, "E1002")], total: 2 });
  reader.readTeamSummaries.mockResolvedValue(new Map([[500, SUMMARY], [501, null]]));
  reader.readEmployeeMonth.mockResolvedValue({ outsideEmployment: false, rule: { code: "DEFAULT", graceDay: 30, graceMonth: 90 }, rows: [], summary: SUMMARY, hasPunches: true });
});

describe("isHead", () => {
  it("is true when the user heads at least one department today (India date), and asks with the user and the campus", async () => {
    expect(await teamAttendanceService.isHead(actor, { nowMs: NOW })).toBe(true);
    expect(repo.headedDepartmentIds).toHaveBeenCalledWith(10, 1, "2027-03-20");
  });

  it("is false, without an error, for someone who heads nothing, for no actor and for no campus", async () => {
    repo.headedDepartmentIds.mockResolvedValue([]);
    expect(await teamAttendanceService.isHead(actor, { nowMs: NOW })).toBe(false);
    expect(await teamAttendanceService.isHead(null)).toBe(false);
    expect(await teamAttendanceService.isHead({ ...actor, activeCampusId: null })).toBe(false);
  });

  it("the day is the India day: just after midnight India time on the 21st is the 21st", async () => {
    await teamAttendanceService.isHead(actor, { nowMs: Date.UTC(2027, 2, 20, 18, 45) });
    expect(repo.headedDepartmentIds).toHaveBeenLastCalledWith(10, 1, "2027-03-21");
  });
});

describe("getTeam - who may see what", () => {
  it("someone who heads nothing is refused (FORBIDDEN) and nothing is read", async () => {
    repo.headedDepartmentIds.mockResolvedValue([]);
    await expect(teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listPeople).not.toHaveBeenCalled();
  });

  it("a head with no role right at all is allowed: the head record is the whole authorization", async () => {
    await expect(teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW })).resolves.toMatchObject({ state: "OK" });
  });

  it("with no department chosen it lists every headed department and everything below it", async () => {
    await teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW });
    const [campusId, ids] = repo.listPeople.mock.calls[0];
    expect(campusId).toBe(1);
    expect([...ids].sort()).toEqual([1, 2, 3, 4, 9]);
  });

  it("with child departments switched off it lists only the departments the user heads", async () => {
    await teamAttendanceService.getTeam(actor, { includeChildren: false }, "2027-03", { nowMs: NOW });
    expect([...repo.listPeople.mock.calls[0][1]].sort()).toEqual([1, 9]);
  });

  it("a chosen department brings its own subtree: Ward A with ICU, not Pharmacy", async () => {
    await teamAttendanceService.getTeam(actor, { departmentId: 2 }, "2027-03", { nowMs: NOW });
    expect([...repo.listPeople.mock.calls[0][1]].sort()).toEqual([2, 3]);
  });

  it("a chosen department without its children is just itself", async () => {
    await teamAttendanceService.getTeam(actor, { departmentId: 1, includeChildren: false }, "2027-03", { nowMs: NOW });
    expect(repo.listPeople.mock.calls[0][1]).toEqual([1]);
  });

  it("a department the user does not head (or that does not exist) is 'not found', and no people are read", async () => {
    await expect(teamAttendanceService.getTeam(actor, { departmentId: 77 }, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.listPeople).not.toHaveBeenCalled();
  });

  it("asks the repository for the tree of the headed departments only, in the user's campus", async () => {
    await teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW });
    expect(repo.listDepartmentTree).toHaveBeenCalledWith(1, [1, 9]);
  });
});

describe("getTeam - the result", () => {
  it("returns the people with their month summary, the picker list in tree order with depth and headed, and the page", async () => {
    const result = await teamAttendanceService.getTeam(actor, { q: " 10 ", page: 1 }, "2027-03", { nowMs: NOW });
    expect(result).toMatchObject({ state: "OK", month: "2027-03", current: "2027-03", selected: { departmentId: null, includeChildren: true, q: "10" }, page: { page: 1, pageSize: 20, total: 2 } });
    expect(result.people).toEqual([
      { employmentId: 500, empNo: "E1001", fullName: "Person E1001", departmentName: "Medicine", summary: SUMMARY },
      { employmentId: 501, empNo: "E1002", fullName: "Person E1002", departmentName: "Medicine", summary: null },
    ]);
    expect(result.departments.map((d) => [d.name, d.depth, d.headed])).toEqual([["Medicine", 0, true], ["Ward A", 1, false], ["ICU", 2, false], ["Pharmacy", 1, false], ["Billing", 0, true]]);
    const names = result.departments.map((d) => d.name);
    expect(names.indexOf("Ward A")).toBe(names.indexOf("Medicine") + 1);
    expect(names.indexOf("ICU")).toBe(names.indexOf("Ward A") + 1);
    expect(result.departments.find((d) => d.name === "ICU")).toMatchObject({ depth: 2, headed: false });
    expect(result.departments.find((d) => d.name === "Medicine")).toMatchObject({ depth: 0, headed: true });
  });

  it("pages 20 at a time and passes the search to the repository", async () => {
    await teamAttendanceService.getTeam(actor, { q: "nurse", page: 3 }, "2027-03", { nowMs: NOW });
    expect(repo.listPeople).toHaveBeenCalledWith(1, expect.any(Array), "2027-03-01", "2027-03-31", { search: "nurse", limit: 20, offset: 40 });
  });

  it("a bad page falls back to page 1; a long search is cut to 60", async () => {
    await teamAttendanceService.getTeam(actor, { q: "x".repeat(90), page: -4 }, "2027-03", { nowMs: NOW });
    const options = repo.listPeople.mock.calls[0][4];
    expect(options.offset).toBe(0);
    expect(options.search).toHaveLength(60);
  });

  it("reads the summaries of the whole page in one call, not one per person", async () => {
    await teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW });
    expect(reader.readTeamSummaries).toHaveBeenCalledTimes(1);
    expect(reader.readTeamSummaries.mock.calls[0][0].people).toHaveLength(2);
  });

  it("a month in the future or before 2020 is refused before anything is read", async () => {
    await expect(teamAttendanceService.getTeam(actor, {}, "2027-04", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(teamAttendanceService.getTeam(actor, {}, "2019-12", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.headedDepartmentIds).not.toHaveBeenCalled();
  });

  it("with no month it is the current India month", async () => {
    expect((await teamAttendanceService.getTeam(actor, {}, "", { nowMs: NOW })).month).toBe("2027-03");
  });

  it("never returns the internal Emp ID", async () => {
    expect(JSON.stringify(await teamAttendanceService.getTeam(actor, {}, "2027-03", { nowMs: NOW }))).not.toMatch(/empId|emp_id/);
  });
});

describe("getEmployee", () => {
  it("shows the employee's month when the employment is in a department the user heads or below, checking against ALL visible departments", async () => {
    repo.listPeople.mockResolvedValue({ rows: [person(500, "E1001")], total: 1 });
    const result = await teamAttendanceService.getEmployee(actor, "500", "2027-03", { nowMs: NOW });
    expect(result).toMatchObject({ state: "OK", employee: { empNo: "E1001", fullName: "Person E1001", departmentName: "Medicine" }, summary: SUMMARY });
    const [, ids, , , options] = repo.listPeople.mock.calls[0];
    expect([...ids].sort()).toEqual([1, 2, 3, 4, 9]);
    expect(options).toMatchObject({ employmentId: 500, limit: 1 });
  });

  it("an employment outside the departments is 'not found' and nothing of it is read", async () => {
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    await expect(teamAttendanceService.getEmployee(actor, "999", "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(reader.readEmployeeMonth).not.toHaveBeenCalled();
  });

  it("someone who heads nothing is refused", async () => {
    repo.headedDepartmentIds.mockResolvedValue([]);
    await expect(teamAttendanceService.getEmployee(actor, "500", "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("an id that is not a positive whole number is 'not found' without a query", async () => {
    for (const bad of ["abc", "0", "-3", "1.5", "", undefined]) await expect(teamAttendanceService.getEmployee(actor, bad, "2027-03", { nowMs: NOW }), String(bad)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.listPeople).not.toHaveBeenCalled();
  });

  it("an out-of-range month is refused", async () => {
    await expect(teamAttendanceService.getEmployee(actor, "500", "2031-01", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
