import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1 })) }));
vi.mock("@/features/attendance/services/attendanceRuleService", () => ({ attendanceRuleService: { create: vi.fn(), update: vi.fn() } }));

const { runAction } = await import("@/lib/auth/run-action");
const { attendanceRuleService } = await import("@/features/attendance/services/attendanceRuleService");
const { createAttendanceRuleAction, updateAttendanceRuleAction } = await import("@/features/attendance/actions/attendance-rule-actions");

beforeEach(() => vi.clearAllMocks());

describe("attendance rule actions", () => {
  it("create runs the service as the signed-in actor and refreshes the list", async () => {
    attendanceRuleService.create.mockResolvedValue({ id: 21 });
    const data = { code: "WARD" };
    await expect(createAttendanceRuleAction(data)).resolves.toEqual({ id: 21 });
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(attendanceRuleService.create).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 }, data);
    expect(revalidatePath).toHaveBeenCalledWith("/settings/hrm/attendance-rules");
  });

  it("update passes the id and the data and refreshes the list", async () => {
    attendanceRuleService.update.mockResolvedValue({ id: 9, changed: true });
    await updateAttendanceRuleAction(9, { name: "x" });
    expect(attendanceRuleService.update).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 }, 9, { name: "x" });
    expect(revalidatePath).toHaveBeenCalledWith("/settings/hrm/attendance-rules");
  });

  it("does not refresh the list when the service refuses", async () => {
    attendanceRuleService.create.mockRejectedValue(new Error("boom"));
    await expect(createAttendanceRuleAction({})).rejects.toThrow("boom");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
