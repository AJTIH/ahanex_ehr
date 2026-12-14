// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh }) }));
vi.mock("@/features/consultation-setting/actions/setting-actions", () => ({
  addSessionAction: vi.fn(),
  updateSessionAction: vi.fn(),
  saveScheduleAction: vi.fn(),
  updateSettingsAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const actions = await import("@/features/consultation-setting/actions/setting-actions");
const { ScheduleGrid } = await import("@/features/consultation-setting/components/schedule-grid");
const { SessionDialog } = await import("@/features/consultation-setting/components/session-dialog");
const { SettingsForm } = await import("@/features/consultation-setting/components/settings-form");
const { DoctorPicker } = await import("@/features/consultation-setting/components/doctor-picker");

const sessions = [
  { id: 1, name: "Morning", startTime: "09:00:00", endTime: "13:00:00", isActive: true },
  { id: 2, name: "Evening", startTime: "17:00:00", endTime: "20:00:00", isActive: true },
];
const doctor = { id: 4, fullName: "Dr. A. Kumar" };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ScheduleGrid", () => {
  it("shows every day and session, with the saved days filled in and the rest Off", () => {
    render(<ScheduleGrid doctor={doctor} sessions={sessions} cells={[{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 }]} canEdit />);
    expect(screen.getByText("Monday")).toBeTruthy();
    expect(screen.getByText("Sunday")).toBeTruthy();
    expect(screen.getByLabelText("Monday Morning tokens").value).toBe("30");
    expect(screen.queryByLabelText("Monday Evening tokens")).toBeNull();
    expect(screen.getAllByRole("combobox")).toHaveLength(14);
  });

  it("saves the whole week, with the number only for days that are not Off", async () => {
    actions.saveScheduleAction.mockResolvedValue({ changed: 1 });
    const user = userEvent.setup();
    render(<ScheduleGrid doctor={doctor} sessions={sessions} cells={[{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 }]} canEdit />);
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    await waitFor(() => expect(actions.saveScheduleAction).toHaveBeenCalled());
    const payload = actions.saveScheduleAction.mock.calls[0][0];
    expect(payload.doctorId).toBe(4);
    expect(payload.cells).toHaveLength(14);
    expect(payload.cells.find((c) => c.weekday === 1 && c.sessionId === 1)).toEqual({ weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 });
    expect(payload.cells.find((c) => c.weekday === 2 && c.sessionId === 1)).toEqual({ weekday: 2, sessionId: 1, mode: "OFF", value: null });
  });

  it("copies Monday to every other day", async () => {
    const user = userEvent.setup();
    render(<ScheduleGrid doctor={doctor} sessions={sessions} cells={[{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 }]} canEdit />);
    await user.click(screen.getByRole("button", { name: /Copy Monday/ }));
    expect(screen.getByLabelText("Sunday Morning tokens").value).toBe("30");
    expect(screen.queryByLabelText("Sunday Evening tokens")).toBeNull();
  });

  it("will not save a slot that does not fit the session", async () => {
    const user = userEvent.setup();
    render(<ScheduleGrid doctor={doctor} sessions={sessions} cells={[{ weekday: 1, sessionId: 2, mode: "SLOT", value: 10 }]} canEdit />);
    const minutes = screen.getByLabelText("Monday Evening minutes per slot");
    await user.clear(minutes);
    await user.type(minutes, "200");
    await user.click(screen.getByRole("button", { name: "Save schedule" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Monday, Evening: A slot of 200 minutes does not fit in the Evening session.");
    expect(actions.saveScheduleAction).not.toHaveBeenCalled();
  });

  it("is read-only without the edit right", () => {
    render(<ScheduleGrid doctor={doctor} sessions={sessions} cells={[]} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Save schedule" })).toBeNull();
  });

  it("asks for a session first when there is none", () => {
    render(<ScheduleGrid doctor={doctor} sessions={[]} cells={[]} canEdit />);
    expect(screen.getByText(/Add a session first/)).toBeTruthy();
  });
});

describe("SessionDialog", () => {
  it("adds a session through the add action", async () => {
    actions.addSessionAction.mockResolvedValue({ id: 3 });
    const user = userEvent.setup();
    render(<SessionDialog />);
    await user.click(screen.getByRole("button", { name: /Add session/ }));
    await user.type(await screen.findByLabelText(/^Name/), "Night");
    await user.click(screen.getAllByRole("button", { name: "Add session" }).at(-1));
    await waitFor(() => expect(actions.addSessionAction).toHaveBeenCalledWith({ name: "Night", startTime: "09:00", endTime: "13:00", isActive: true }));
    expect(refresh).toHaveBeenCalled();
  });

  it("refuses an end time before the start time", async () => {
    const user = userEvent.setup();
    render(<SessionDialog session={{ id: 1, name: "Morning", startTime: "09:00:00", endTime: "13:00:00", isActive: true }} />);
    await user.click(screen.getByRole("button", { name: "Edit Morning" }));
    const end = await screen.findByLabelText(/Ends at/);
    await user.clear(end);
    await user.type(end, "08:00");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("The session must end after it starts.")).toBeTruthy();
    expect(actions.updateSessionAction).not.toHaveBeenCalled();
  });
});

describe("SettingsForm", () => {
  const settings = { freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false };

  it("saves the rules as numbers", async () => {
    actions.updateSettingsAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SettingsForm settings={settings} canEdit />);
    await user.clear(screen.getByLabelText(/Free revisit/));
    await user.type(screen.getByLabelText(/Free revisit/), "7");
    await user.click(screen.getByRole("checkbox", { name: /beyond the limit/ }));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(actions.updateSettingsAction).toHaveBeenCalledWith({ freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: true }));
  });

  it("shows a message for a number out of range and does not save", async () => {
    const user = userEvent.setup();
    render(<SettingsForm settings={settings} canEdit />);
    await user.clear(screen.getByLabelText(/Book ahead/));
    await user.type(screen.getByLabelText(/Book ahead/), "99");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("At most 60 days.")).toBeTruthy();
    expect(actions.updateSettingsAction).not.toHaveBeenCalled();
  });

  it("has no save button without the edit right", () => {
    render(<SettingsForm settings={settings} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  });
});

describe("DoctorPicker", () => {
  it("shows the chosen doctor", () => {
    render(<DoctorPicker doctors={[{ id: 4, name: "Dr. A. Kumar", hasSchedule: true }]} selectedId={4} basePath="/settings/clinic/consultation" />);
    expect(screen.getByRole("combobox", { name: "Doctor" }).textContent).toContain("Dr. A. Kumar");
  });
});
