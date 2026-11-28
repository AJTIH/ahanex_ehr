// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

vi.mock("@/features/attendance/actions/punch-sync-actions", () => ({ savePunchSyncSettingsAction: vi.fn(), requestPunchRunAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { savePunchSyncSettingsAction, requestPunchRunAction } = await import("@/features/attendance/actions/punch-sync-actions");
const { notifyError } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { PunchSyncSettingsForm } = await import("@/features/attendance/components/punch-sync-settings-form");

const STATE = { enabled: false, intervalMinutes: 2, startDate: "2026-10-01", lastSourceId: null };
const renderForm = (over = {}) => render(<PunchSyncSettingsForm state={STATE} configured readOnly={false} {...over} />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  savePunchSyncSettingsAction.mockResolvedValue({ ok: true });
  requestPunchRunAction.mockResolvedValue({ ok: true });
});

describe("PunchSyncSettingsForm", () => {
  it("shows the current settings", () => {
    renderForm();
    expect(isChecked(screen.getByRole("switch", { name: "Copy punches from the ZK software" }))).toBe(false);
    expect(screen.getByLabelText("Minutes between polls").value).toBe("2");
    expect(screen.getByLabelText("First day to import").value).toBe("2026-10-01");
  });

  it("Save sends the three values once and says it was saved", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("switch", { name: "Copy punches from the ZK software" }));
    await user.clear(screen.getByLabelText("Minutes between polls"));
    await user.type(screen.getByLabelText("Minutes between polls"), "5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(savePunchSyncSettingsAction).toHaveBeenCalledTimes(1));
    expect(savePunchSyncSettingsAction).toHaveBeenCalledWith({ enabled: true, intervalMinutes: 5, startDate: "2026-10-01" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Punch sync settings saved"));
  });

  it("refuses an interval of 0 and one above 60 with a message, and does not call the server", async () => {
    const user = userEvent.setup();
    renderForm();
    const interval = screen.getByLabelText("Minutes between polls");
    await user.clear(interval);
    await user.type(interval, "0");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter at least 1 minute.")).toBeTruthy();
    await user.clear(interval);
    await user.type(interval, "61");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter at most 60 minutes.")).toBeTruthy();
    expect(savePunchSyncSettingsAction).not.toHaveBeenCalled();
  });

  it("keeps the values and shows the server's message when the save is refused", async () => {
    savePunchSyncSettingsAction.mockResolvedValue({ __actionError: "You do not have permission to do this." });
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("switch", { name: "Copy punches from the ZK software" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't save the punch sync settings", "You do not have permission to do this."));
    expect(isChecked(screen.getByRole("switch", { name: "Copy punches from the ZK software" }))).toBe(true);
  });

  it("the first day cannot be changed after the first import, and the sentence says so", () => {
    renderForm({ state: { ...STATE, lastSourceId: 6247731 } });
    expect(screen.getByLabelText("First day to import").disabled).toBe(true);
    expect(screen.getByText("The start day cannot change after the first import.")).toBeTruthy();
  });

  it("Run now asks for a poll and says the worker will pick it up", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: /Run now/ }));
    await waitFor(() => expect(requestPunchRunAction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("A poll was requested", expect.objectContaining({ description: expect.stringContaining("10 seconds") })));
  });

  it("Run now is disabled, with the reason, while the ZK database is not configured", () => {
    renderForm({ configured: false });
    expect(screen.getByRole("button", { name: /Run now/ }).disabled).toBe(true);
    expect(screen.getByText("Run now needs the ZK database settings in .env.")).toBeTruthy();
  });

  it("is read-only without the Edit right: fields disabled and no buttons", () => {
    renderForm({ readOnly: true });
    expect(screen.getByLabelText("Minutes between polls").disabled).toBe(true);
    expect(screen.getByRole("switch", { name: "Copy punches from the ZK software" }).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull();
  });

  it("offline: Save and Run now are disabled and a connection is asked for", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    renderForm();
    expect(screen.getByRole("button", { name: "Save" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Run now/ }).disabled).toBe(true);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
  });
});
