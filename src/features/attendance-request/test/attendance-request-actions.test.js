import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1, personId: 100 })) }));
vi.mock("@/features/attendance-request/services/regularizationService", () => ({ regularizationService: { preview: vi.fn(), submit: vi.fn(), withdraw: vi.fn() } }));
vi.mock("@/features/attendance-request/services/oneHourService", () => ({ oneHourService: { preview: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), cancel: vi.fn() } }));

const { regularizationService } = await import("@/features/attendance-request/services/regularizationService");
const { oneHourService } = await import("@/features/attendance-request/services/oneHourService");
const actions = await import("@/features/attendance-request/actions/attendance-request-actions");

const actor = { id: 10, activeCampusId: 1, personId: 100 };
const REFRESHED = ["/hr/attendance", "/hr/attendance/requests", "/approvals"];
const refreshedAll = () => {
  for (const path of REFRESHED) expect(revalidatePath).toHaveBeenCalledWith(path);
  expect(revalidatePath).toHaveBeenCalledWith("/hr/team-attendance", "layout");
  expect(revalidatePath).toHaveBeenCalledWith("/hr/attendance-report", "layout");
};
beforeEach(() => vi.clearAllMocks());

describe("missed-punch request actions", () => {
  it("preview runs the service as the signed-in actor and refreshes nothing (it writes nothing)", async () => {
    regularizationService.preview.mockResolvedValue({ errors: [] });
    await expect(actions.previewRegularizationAction({ date: "2027-03-19" })).resolves.toEqual({ errors: [] });
    expect(regularizationService.preview).toHaveBeenCalledWith(actor, { date: "2027-03-19" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("submit and withdraw run as the actor and refresh My attendance, My requests, the team sheets, the report and the approvals inbox", async () => {
    regularizationService.submit.mockResolvedValue({ requestId: 5, requestNo: "MP-2027-000005" });
    regularizationService.withdraw.mockResolvedValue({ ok: true });
    await expect(actions.submitRegularizationAction({ date: "2027-03-19" })).resolves.toEqual({ requestId: 5, requestNo: "MP-2027-000005" });
    refreshedAll();
    revalidatePath.mockClear();
    await expect(actions.withdrawRegularizationAction(5)).resolves.toEqual({ ok: true });
    expect(regularizationService.withdraw).toHaveBeenCalledWith(actor, 5);
    refreshedAll();
  });

  it("a refusal from the service is passed on and nothing is refreshed", async () => {
    regularizationService.submit.mockRejectedValue(new Error("The last day to ask was 12-03-2027."));
    await expect(actions.submitRegularizationAction({ date: "2027-03-10" })).rejects.toThrow(/last day to ask/);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("one-hour request actions", () => {
  it("preview refreshes nothing", async () => {
    oneHourService.preview.mockResolvedValue({ errors: [] });
    await actions.previewOneHourAction({ date: "2027-03-22" });
    expect(oneHourService.preview).toHaveBeenCalledWith(actor, { date: "2027-03-22" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("submit, withdraw and cancel run as the actor and refresh the same screens", async () => {
    oneHourService.submit.mockResolvedValue({ requestId: 8, requestNo: "OH-2027-000008" });
    oneHourService.withdraw.mockResolvedValue({ ok: true });
    oneHourService.cancel.mockResolvedValue({ ok: true });
    await expect(actions.submitOneHourAction({ date: "2027-03-22", reason: "Family" })).resolves.toEqual({ requestId: 8, requestNo: "OH-2027-000008" });
    refreshedAll();
    revalidatePath.mockClear();
    await actions.withdrawOneHourAction(8);
    expect(oneHourService.withdraw).toHaveBeenCalledWith(actor, 8);
    refreshedAll();
    revalidatePath.mockClear();
    await actions.cancelOneHourAction(8, { reason: "Plans changed" });
    expect(oneHourService.cancel).toHaveBeenCalledWith(actor, 8, { reason: "Plans changed" });
    refreshedAll();
  });
});
