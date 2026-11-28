import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1 })) }));
vi.mock("@/features/roster/services/rosterService", () => ({
  rosterService: { save: vi.fn(), publish: vi.fn(), copyPreviousMonth: vi.fn() },
}));

const { runAction } = await import("@/lib/auth/run-action");
const { rosterService } = await import("@/features/roster/services/rosterService");
const { saveRosterAction, publishRosterAction, copyPreviousMonthAction } = await import("@/features/roster/actions/roster-actions");

beforeEach(() => vi.clearAllMocks());

describe("roster actions", () => {
  it("save runs the service as the signed-in actor and refreshes the roster page", async () => {
    rosterService.save.mockResolvedValue({ saved: 1, cleared: 0, periods: [] });
    const data = { departmentId: 5, changes: [], tokens: {} };
    await expect(saveRosterAction(data)).resolves.toEqual({ saved: 1, cleared: 0, periods: [] });
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(rosterService.save).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 }, data);
    expect(revalidatePath).toHaveBeenCalledWith("/hr/roster");
  });

  it("publish runs the service and refreshes the page", async () => {
    rosterService.publish.mockResolvedValue({ status: "PUBLISHED" });
    await publishRosterAction({ departmentId: 5, month: "2027-03-01", token: "t" });
    expect(rosterService.publish).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/hr/roster");
  });

  it("copy refreshes the page after a real run but not after a dry run", async () => {
    rosterService.copyPreviousMonth.mockResolvedValue({ filled: 3 });
    await copyPreviousMonthAction({ departmentId: 5, month: "2027-03-01", dryRun: true });
    expect(revalidatePath).not.toHaveBeenCalled();
    await copyPreviousMonthAction({ departmentId: 5, month: "2027-03-01", dryRun: false });
    expect(revalidatePath).toHaveBeenCalledWith("/hr/roster");
  });

  it("does not refresh the page when the service refuses (the error becomes the action result)", async () => {
    rosterService.save.mockRejectedValue(new Error("boom"));
    await expect(saveRosterAction({})).rejects.toThrow("boom"); // runAction is mocked to pass the error through
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
