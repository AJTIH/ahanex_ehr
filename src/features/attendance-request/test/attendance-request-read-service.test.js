import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/attendance-request/repositories/attendanceRequestRepository", () => ({ listRegularizationDays: vi.fn(), listPermissionDays: vi.fn() }));

const repo = await import("@/features/attendance-request/repositories/attendanceRequestRepository");
const { attendanceRequestReadService } = await import("@/features/attendance-request/services/attendanceRequestReadService");

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRegularizationDays.mockResolvedValue([]);
  repo.listPermissionDays.mockResolvedValue([]);
});

describe("attendanceRequestReadService.listForMany", () => {
  it("groups the requests of a page of people by employment, each person with only their own, in date order", async () => {
    repo.listRegularizationDays.mockResolvedValue([
      { employmentId: 1, date: "2027-03-03", status: "APPROVED", missing: "OUT", claimedIn: null, claimedOut: "17:00" },
      { employmentId: 2, date: "2027-03-04", status: "PENDING", missing: "IN", claimedIn: "09:05", claimedOut: null },
    ]);
    repo.listPermissionDays.mockResolvedValue([{ employmentId: 1, date: "2027-03-10", status: "APPROVED", permittedFrom: "16:00", permittedTo: "17:00" }]);
    const result = await attendanceRequestReadService.listForMany([1, 2, 3], "2027-03-01", "2027-03-31");
    expect(result.get(1)).toEqual({
      regularisations: [{ date: "2027-03-03", status: "APPROVED", missing: "OUT", claimedIn: null, claimedOut: "17:00" }],
      permissions: [{ date: "2027-03-10", status: "APPROVED", permittedFrom: "16:00", permittedTo: "17:00", minutes: 60 }],
    });
    expect(result.get(2)).toEqual({ regularisations: [{ date: "2027-03-04", status: "PENDING", missing: "IN", claimedIn: "09:05", claimedOut: null }], permissions: [] });
    expect(result.has(3)).toBe(false);
  });

  it("reads each kind with ONE query for the whole page", async () => {
    await attendanceRequestReadService.listForMany([1, 2, 3, 4], "2027-03-01", "2027-03-31");
    expect(repo.listRegularizationDays).toHaveBeenCalledTimes(1);
    expect(repo.listRegularizationDays).toHaveBeenCalledWith([1, 2, 3, 4], "2027-03-01", "2027-03-31");
    expect(repo.listPermissionDays).toHaveBeenCalledTimes(1);
  });

  it("an empty page reads nothing", async () => {
    expect(await attendanceRequestReadService.listForMany([], "2027-03-01", "2027-03-31")).toEqual(new Map());
    expect(await attendanceRequestReadService.listForMany(undefined, "2027-03-01", "2027-03-31")).toEqual(new Map());
    expect(repo.listRegularizationDays).not.toHaveBeenCalled();
  });

  it("refuses a bad range: not dates, backwards, or more than 62 days", async () => {
    await expect(attendanceRequestReadService.listForMany([1], "March", "2027-03-31")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(attendanceRequestReadService.listForMany([1], "2027-03-31", "2027-03-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(attendanceRequestReadService.listForMany([1], "2027-01-01", "2027-03-31")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.listRegularizationDays).not.toHaveBeenCalled();
  });

  it("a failing read fails the page instead of showing the days without their requests", async () => {
    repo.listPermissionDays.mockRejectedValue(new Error("database down"));
    await expect(attendanceRequestReadService.listForMany([1], "2027-03-01", "2027-03-31")).rejects.toThrow("database down");
  });
});
