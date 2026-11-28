// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked } from "../../../../test-support/dom.js";

vi.mock("@/features/attendance/actions/punch-sync-actions", () => ({ setTerminalCountsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { setTerminalCountsAction } = await import("@/features/attendance/actions/punch-sync-actions");
const { notifyError } = await import("@/lib/notify");
const { TerminalsTable } = await import("@/features/attendance/components/terminals-table");

const TERMINALS = [
  { id: 1, terminalSn: "CKUH204561099", alias: "DENTAL OP", area: "OLD OPD ENTRANCE", punchCount: 24967, lastPunchAt: "2026-11-25T07:54:31.000Z", countsForAttendance: true },
  { id: 2, terminalSn: "CKUH204560911", alias: "GROUND A BLOCK", area: "GROUND A LIFT", punchCount: 9289, lastPunchAt: "2026-11-25T08:17:34.000Z", countsForAttendance: true },
];
const flag = (name) => screen.getByRole("switch", { name: `Counts for attendance: ${name}` });

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  setTerminalCountsAction.mockResolvedValue({ ok: true });
});

describe("TerminalsTable", () => {
  it("lists every device with its area, serial, punch count and last punch in India time", () => {
    render(<TerminalsTable terminals={TERMINALS} />);
    expect(screen.getByText("DENTAL OP")).toBeTruthy();
    expect(screen.getByText("OLD OPD ENTRANCE")).toBeTruthy();
    expect(screen.getByText("CKUH204561099")).toBeTruthy();
    expect(screen.getByText("24,967")).toBeTruthy();
    expect(screen.getByText("25 Nov, 13:24")).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(2);
    expect(isChecked(flag("DENTAL OP"))).toBe(true);
  });

  it("switching a device off calls the action with its id and the new value", async () => {
    const user = userEvent.setup();
    render(<TerminalsTable terminals={TERMINALS} />);
    await user.click(flag("GROUND A BLOCK"));
    await waitFor(() => expect(setTerminalCountsAction).toHaveBeenCalledWith({ terminalId: 2, countsForAttendance: false }));
    expect(isChecked(flag("GROUND A BLOCK"))).toBe(false);
    expect(isChecked(flag("DENTAL OP"))).toBe(true);
  });

  it("puts the switch back and says why when the server refuses", async () => {
    setTerminalCountsAction.mockResolvedValue({ __actionError: "You do not have permission to do this." });
    const user = userEvent.setup();
    render(<TerminalsTable terminals={TERMINALS} />);
    await user.click(flag("DENTAL OP"));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't change the device", "You do not have permission to do this."));
    await waitFor(() => expect(isChecked(flag("DENTAL OP"))).toBe(true));
  });

  it("without the Edit right the switches are disabled", () => {
    render(<TerminalsTable terminals={TERMINALS} readOnly />);
    for (const s of screen.getAllByRole("switch")) expect(s.disabled).toBe(true);
  });

  it("says no device has punched yet when there are none", () => {
    render(<TerminalsTable terminals={[]} />);
    expect(screen.getByText("No device has punched yet.")).toBeTruthy();
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
  });

  it("names a device without an alias by its serial in the switch label", () => {
    render(<TerminalsTable terminals={[{ ...TERMINALS[0], alias: null }]} />);
    expect(screen.getByRole("switch", { name: "Counts for attendance: CKUH204561099" })).toBeTruthy();
  });
});
