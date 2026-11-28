import { beforeEach, describe, expect, it, vi } from "vitest";

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...args) => revalidatePath(...args) }));
vi.mock("@/lib/auth/run-action", () => ({ runAction: vi.fn(async (fn) => fn({ id: 10, activeCampusId: 1 })) }));
vi.mock("@/features/attendance/services/punchSyncService", () => ({ punchSyncService: { saveSettings: vi.fn(), requestRun: vi.fn(), setTerminalCounts: vi.fn() } }));

const { runAction } = await import("@/lib/auth/run-action");
const { punchSyncService } = await import("@/features/attendance/services/punchSyncService");
const { savePunchSyncSettingsAction, requestPunchRunAction, setTerminalCountsAction } = await import("@/features/attendance/actions/punch-sync-actions");

beforeEach(() => vi.clearAllMocks());

describe("punch sync actions", () => {
  it("save runs the service as the signed-in actor and refreshes the page", async () => {
    punchSyncService.saveSettings.mockResolvedValue({ ok: true });
    const data = { enabled: true, intervalMinutes: 2, startDate: "2026-10-01" };
    await expect(savePunchSyncSettingsAction(data)).resolves.toEqual({ ok: true });
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(punchSyncService.saveSettings).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 }, data);
    expect(revalidatePath).toHaveBeenCalledWith("/settings/hrm/punch-sync");
  });

  it("Run now and the device switch run their service calls and refresh the page", async () => {
    punchSyncService.requestRun.mockResolvedValue({ ok: true });
    punchSyncService.setTerminalCounts.mockResolvedValue({ ok: true });
    await requestPunchRunAction();
    await setTerminalCountsAction({ terminalId: 3, countsForAttendance: false });
    expect(punchSyncService.requestRun).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 });
    expect(punchSyncService.setTerminalCounts).toHaveBeenCalledWith({ id: 10, activeCampusId: 1 }, { terminalId: 3, countsForAttendance: false });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("does not refresh the page when the service refuses", async () => {
    punchSyncService.saveSettings.mockRejectedValue(new Error("boom"));
    await expect(savePunchSyncSettingsAction({})).rejects.toThrow("boom");
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
