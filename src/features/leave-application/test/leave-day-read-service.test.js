import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/leave-application/repositories/leaveApplicationRepository", () => ({ listAttendanceDays: vi.fn() }));

const repo = await import("@/features/leave-application/repositories/leaveApplicationRepository");
const { leaveDayReadService } = await import("@/features/leave-application/services/leaveDayReadService");

const row = (employmentId, date, patch = {}) => ({ employmentId, date, tenths: 10, status: "APPROVED", typeCode: "CL", typeName: "Casual", attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL", ...patch });

beforeEach(() => vi.clearAllMocks());

describe("leaveDayReadService.listForMany", () => {
  it("makes one repository call for the whole page and groups the days by employment, in date order", async () => {
    repo.listAttendanceDays.mockResolvedValue([row(10, "2027-03-03"), row(10, "2027-03-05", { tenths: 5 }), row(11, "2027-03-04", { status: "PENDING" })]);
    const map = await leaveDayReadService.listForMany([10, 11, 12], "2027-03-01", "2027-03-31");
    expect(repo.listAttendanceDays).toHaveBeenCalledTimes(1);
    expect(repo.listAttendanceDays).toHaveBeenCalledWith([10, 11, 12], "2027-03-01", "2027-03-31");
    expect([...map.keys()]).toEqual([10, 11]);
    expect(map.get(10).map((d) => [d.date, d.tenths])).toEqual([["2027-03-03", 10], ["2027-03-05", 5]]);
    expect(map.get(11)[0]).toEqual({ date: "2027-03-04", tenths: 10, status: "PENDING", typeCode: "CL", typeName: "Casual", attendanceCode: "CL", halfDayCode: "HCL", halfDayNoPunchCode: "HDCL" });
    expect(map.get(10)[0]).not.toHaveProperty("employmentId");
  });

  it("an employment with no leave is not in the map", async () => {
    repo.listAttendanceDays.mockResolvedValue([]);
    expect((await leaveDayReadService.listForMany([10], "2027-03-01", "2027-03-31")).size).toBe(0);
  });

  it("returns an empty map without a query when there is nobody to read", async () => {
    expect((await leaveDayReadService.listForMany([], "2027-03-01", "2027-03-31")).size).toBe(0);
    expect(repo.listAttendanceDays).not.toHaveBeenCalled();
  });

  it("refuses a bad date, a range that ends before it starts, and more than 62 days", async () => {
    for (const [from, to] of [["2027-3-1", "2027-03-31"], ["2027-03-31", "2027-03-01"], ["2027-03-01", "2027-05-31"], ["nope", "2027-03-01"]]) {
      await expect(leaveDayReadService.listForMany([10], from, to), `${from} ${to}`).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(repo.listAttendanceDays).not.toHaveBeenCalled();
  });
});
