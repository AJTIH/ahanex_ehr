import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1, personId: 100 })) }));
vi.mock("@/features/leave-application/services/leaveApplicationReadService", () => ({ leaveApplicationReadService: { searchEmployees: vi.fn(), getApplyOptions: vi.fn() } }));
vi.mock("@/features/leave-application/services/leaveApplicationService", () => ({ leaveApplicationService: { preview: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), cancel: vi.fn(), remind: vi.fn() } }));

const { leaveApplicationService } = await import("@/features/leave-application/services/leaveApplicationService");
const { leaveApplicationReadService } = await import("@/features/leave-application/services/leaveApplicationReadService");
const { previewLeaveAction, submitLeaveAction, withdrawLeaveAction, cancelLeaveAction, remindLeaveAction, searchLeaveEmployeesAction, getApplyOptionsAction } = await import("@/features/leave-application/actions/leave-application-actions");

const actor = { id: 10, activeCampusId: 1, personId: 100 };
beforeEach(() => vi.clearAllMocks());

describe("leave application actions", () => {
  it("preview runs the service as the signed-in actor and refreshes nothing (it writes nothing)", async () => {
    leaveApplicationService.preview.mockResolvedValue({ errors: [] });
    await expect(previewLeaveAction({ leaveTypeId: 1 })).resolves.toEqual({ errors: [] });
    expect(leaveApplicationService.preview).toHaveBeenCalledWith(actor, { leaveTypeId: 1 });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("submit, withdraw and cancel run as the actor and refresh My leave, Applications, balances and the approvals inbox", async () => {
    leaveApplicationService.submit.mockResolvedValue({ applicationId: 5, applicationNo: "LV-2027-000005" });
    leaveApplicationService.withdraw.mockResolvedValue({ ok: true });
    leaveApplicationService.cancel.mockResolvedValue({ ok: true, reversed: 1 });
    await expect(submitLeaveAction({ leaveTypeId: 1 })).resolves.toEqual({ applicationId: 5, applicationNo: "LV-2027-000005" });
    await withdrawLeaveAction(5);
    await cancelLeaveAction(5, { reason: "Called back" });
    expect(leaveApplicationService.submit).toHaveBeenCalledWith(actor, { leaveTypeId: 1 });
    expect(leaveApplicationService.withdraw).toHaveBeenCalledWith(actor, 5);
    expect(leaveApplicationService.cancel).toHaveBeenCalledWith(actor, 5, { reason: "Called back" });
    for (const path of ["/hr/leave/my", "/hr/leave/applications", "/approvals"]) expect(revalidatePath).toHaveBeenCalledWith(path);
    expect(revalidatePath).toHaveBeenCalledWith("/hr/leave/balances", "layout");
  });

  it("the apply-on-behalf lookups run as the actor and refresh nothing (they only read)", async () => {
    leaveApplicationReadService.searchEmployees.mockResolvedValue([{ employmentId: 55 }]);
    leaveApplicationReadService.getApplyOptions.mockResolvedValue({ today: "2027-03-10" });
    await expect(searchLeaveEmployeesAction("anil")).resolves.toEqual([{ employmentId: 55 }]);
    await expect(getApplyOptionsAction(55)).resolves.toEqual({ today: "2027-03-10" });
    expect(leaveApplicationReadService.searchEmployees).toHaveBeenCalledWith(actor, "anil");
    expect(leaveApplicationReadService.getApplyOptions).toHaveBeenCalledWith(actor, 55);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("remind runs as the actor and refreshes the Applications list", async () => {
    leaveApplicationService.remind.mockResolvedValue({ reminded: 2 });
    await expect(remindLeaveAction(5)).resolves.toEqual({ reminded: 2 });
    expect(leaveApplicationService.remind).toHaveBeenCalledWith(actor, 5);
    expect(revalidatePath).toHaveBeenCalledWith("/hr/leave/applications");
  });

  it("does not refresh anything when the service refuses", async () => {
    leaveApplicationService.submit.mockRejectedValue(new Error("boom"));
    await expect(submitLeaveAction({})).rejects.toThrow("boom");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
