import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1 })) }));
vi.mock("@/features/leave-balance/services/leaveOpeningBulkService", () => ({ leaveOpeningBulkService: { saveBulk: vi.fn(), confirmImport: vi.fn() } }));

const { leaveOpeningBulkService } = await import("@/features/leave-balance/services/leaveOpeningBulkService");
const { saveOpeningBalancesAction, confirmOpeningImportAction } = await import("@/features/leave-balance/actions/leave-opening-actions");

const actor = { id: 10, activeCampusId: 1 };
beforeEach(() => vi.clearAllMocks());

describe("leave opening actions", () => {
  it("save runs the service as the signed-in actor and refreshes the balances and the opening page", async () => {
    leaveOpeningBulkService.saveBulk.mockResolvedValue({ saved: 2, skipped: 0, failed: 0, failures: [] });
    const data = { asOn: "2026-12-31", note: "Opening", rows: [] };
    await expect(saveOpeningBalancesAction(data)).resolves.toEqual({ saved: 2, skipped: 0, failed: 0, failures: [] });
    expect(leaveOpeningBulkService.saveBulk).toHaveBeenCalledWith(actor, data);
    expect(revalidatePath).toHaveBeenCalledWith("/hr/leave/balances", "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/hr/leave/opening");
  });

  it("confirm runs the import confirm the same way", async () => {
    leaveOpeningBulkService.confirmImport.mockResolvedValue({ saved: 1, skipped: 0, failed: 0, failures: [] });
    const data = { asOn: "2026-12-31", note: "Opening", rows: [] };
    await confirmOpeningImportAction(data);
    expect(leaveOpeningBulkService.confirmImport).toHaveBeenCalledWith(actor, data);
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("does not refresh anything when the service refuses", async () => {
    leaveOpeningBulkService.saveBulk.mockRejectedValue(new Error("boom"));
    await expect(saveOpeningBalancesAction({})).rejects.toThrow("boom");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
