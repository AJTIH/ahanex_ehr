import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { clockOn } from "../rules/day-status";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/attendance/repositories/teamAttendanceRepository", () => ({ listScopedDepartments: vi.fn(), listPeople: vi.fn(), headedDepartmentIds: vi.fn(), listDepartmentTree: vi.fn() }));
vi.mock("@/features/attendance/services/attendanceMonthReader", async () => {
  const actual = await vi.importActual("@/features/attendance/services/attendanceMonthReader");
  return { ...actual, readTeamDayRows: vi.fn(), readTeamSummaries: vi.fn(), readEmployeeMonth: vi.fn() };
});

const repo = await import("@/features/attendance/repositories/teamAttendanceRepository");
const reader = await import("@/features/attendance/services/attendanceMonthReader");
const { auditService } = await import("@/services/auditService");
const { attendanceReportService } = await import("@/features/attendance/services/attendanceReportService");

const VIEW = "HR.ATTENDREPORT.VIEW";
const NOW = clockOn("2027-03-20", "12:00");
const dept = (id, name, parentId, organizationId, organizationName) => ({ id, name, parentId, organizationId, organizationName, depth: 0 });
const ALL = [dept(1, "Medicine", null, 3, "Hospital"), dept(2, "Ward A", 1, 3, "Hospital"), dept(7, "Anatomy", null, 5, "College")];
const person = (employmentId) => ({ employmentId, empNo: String(4000 + employmentId), fullName: `Person ${employmentId}`, organizationId: 3, startedOn: "2026-01-05", endedOn: null, departmentName: "Medicine" });
const people = (n) => Array.from({ length: n }, (_, i) => person(i + 1));
const campusWide = makeActor({ permissions: [VIEW] });
const nobody = makeActor({ permissions: [] });
const orgScoped = makeActor({ permissions: [], scoped: { [VIEW]: { organizationIds: [3] } } });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listScopedDepartments.mockResolvedValue(ALL);
  reader.readTeamDayRows.mockImplementation(async ({ people: chunk }) => new Map(chunk.map((p) => [p.employmentId, { rows: [], summary: {} }])));
});

describe("attendanceReportService.getSheet", () => {
  it("gives one screen page of 50 with the 31 days of March and the page total", async () => {
    repo.listPeople.mockResolvedValue({ rows: people(50), total: 230 });
    const data = await attendanceReportService.getSheet(campusWide, { page: 2 }, "2027-03", { nowMs: NOW });
    expect(data.days).toHaveLength(31);
    expect(data.people).toHaveLength(50);
    expect(data.page).toEqual({ page: 2, pageSize: 50, total: 230 });
    // listPeople(campusId, departmentIds, from, to, options): the paging window is the fifth argument.
    expect(repo.listPeople.mock.calls[0][4]).toMatchObject({ limit: 50, offset: 50 });
  });

  it("refuses without the right (403) and shows nothing audited as an export", async () => {
    await expect(attendanceReportService.getSheet(nobody, {}, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("an organization outside the scope is not found", async () => {
    repo.listScopedDepartments.mockResolvedValue(ALL.filter((d) => d.organizationId === 3));
    await expect(attendanceReportService.getSheet(orgScoped, { organizationId: 5 }, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("an empty selection is an empty list, not an error", async () => {
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    const data = await attendanceReportService.getSheet(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(data.people).toEqual([]);
    expect(reader.readTeamDayRows).not.toHaveBeenCalled();
  });

  it("is not audited as an export", async () => {
    repo.listPeople.mockResolvedValue({ rows: people(2), total: 2 });
    await attendanceReportService.getSheet(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });
});

describe("attendanceReportService.getSheetForExport", () => {
  it("reads 230 people in chunks of 100 and audits the export once", async () => {
    repo.listPeople.mockResolvedValue({ rows: people(230), total: 230 });
    const data = await attendanceReportService.getSheetForExport(campusWide, {}, "2027-03", { nowMs: NOW, format: "xlsx" });
    expect(data.people).toHaveLength(230);
    expect(reader.readTeamDayRows).toHaveBeenCalledTimes(3);
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ATTENDANCE_SHEET_EXPORTED", entityType: "attendance_sheet" }));
  });

  it("refuses more than 1500 people before reading any day, and audits nothing", async () => {
    repo.listPeople.mockResolvedValue({ rows: people(1501), total: 1800 });
    await expect(attendanceReportService.getSheetForExport(campusWide, {}, "2027-03", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(reader.readTeamDayRows).not.toHaveBeenCalled();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("a bad month is a validation error", async () => {
    await expect(attendanceReportService.getSheetForExport(campusWide, {}, "2019-01", { nowMs: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("an empty selection still gives an (empty) result and one audit row", async () => {
    repo.listPeople.mockResolvedValue({ rows: [], total: 0 });
    const data = await attendanceReportService.getSheetForExport(campusWide, {}, "2027-03", { nowMs: NOW });
    expect(data.people).toEqual([]);
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
  });
});
