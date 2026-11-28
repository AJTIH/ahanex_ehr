import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/roster/repositories/rosterRepository", () => ({ listPublishedDays: vi.fn() }));

const repo = await import("@/features/roster/repositories/rosterRepository");
const { rosterReadService } = await import("@/features/roster/services/rosterReadService");

beforeEach(() => {
  vi.clearAllMocks();
  repo.listPublishedDays.mockResolvedValue([{ date: "2027-03-03" }]);
});

describe("rosterReadService.getPublishedDays", () => {
  it("reads the published days of one employment", async () => {
    await expect(rosterReadService.getPublishedDays("12", "2027-03-01", "2027-03-31")).resolves.toEqual([{ date: "2027-03-03" }]);
    expect(repo.listPublishedDays).toHaveBeenCalledWith(12, "2027-03-01", "2027-03-31");
  });

  it("accepts a range of exactly 62 days and refuses 63", async () => {
    await expect(rosterReadService.getPublishedDays(1, "2027-03-01", "2027-05-01")).resolves.toBeTruthy(); // 2027-03-01 .. 2027-05-01 = 62 days
    await expect(rosterReadService.getPublishedDays(1, "2027-03-01", "2027-05-02")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a range that is the wrong way round and text that is not a date", async () => {
    await expect(rosterReadService.getPublishedDays(1, "2027-03-31", "2027-03-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(rosterReadService.getPublishedDays(1, "March", "2027-03-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.listPublishedDays).not.toHaveBeenCalled();
  });
});
