// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/hr/roster",
}));
vi.mock("@/features/roster/actions/roster-actions", () => ({ saveRosterAction: vi.fn(), publishRosterAction: vi.fn(), copyPreviousMonthAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const { saveRosterAction, publishRosterAction, copyPreviousMonthAction } = await import("@/features/roster/actions/roster-actions");
const { notifyError } = await import("@/lib/notify");
const { toast } = await import("sonner");
const { RosterWorkspace } = await import("@/features/roster/components/roster-workspace");

const SHIFTS = [
  { id: 7, code: "M", name: "Morning", kind: "WORK" },
  { id: 8, code: "E", name: "Evening", kind: "WORK" },
];
const DEPARTMENTS = [{ id: 30, name: "Billing", organizationId: 3, organizationName: "Hospital" }];
const dates = ["2027-03-01", "2027-03-02", "2027-03-03"];
const period = (over = {}) => ({ month: "2027-03-01", status: "DRAFT", token: "tok-1", isLocked: false, lockAt: "2027-04-01T12:30:00.000Z", entryCount: 1, canEdit: true, canPublish: false, ...over });

function makeGrid(over = {}) {
  return {
    department: { id: 30, name: "Billing", organizationName: "Hospital", hasChildren: false },
    from: "2027-03-01",
    to: "2027-03-03",
    days: dates.map((date, i) => ({ date, weekday: i + 1, holiday: null })),
    shifts: SHIFTS,
    periods: [period()],
    rows: [
      { employmentId: 1, empNo: "1001", fullName: "Anu Thomas", cells: { "2027-03-01": { shiftId: 7, code: "M" } }, assigned: Object.fromEntries(dates.map((d) => [d, true])) },
      { employmentId: 2, empNo: "1002", fullName: "Bino Raj", cells: {}, assigned: Object.fromEntries(dates.map((d) => [d, true])) },
    ],
    page: { page: 1, pageSize: 50, total: 120 },
    ...over,
  };
}
const SELECTED = { departmentId: 30, mode: "month", month: "2027-03", from: "", to: "", q: "" };
const renderWorkspace = (grid = makeGrid(), selected = SELECTED) =>
  render(<RosterWorkspace departments={DEPARTMENTS} selected={selected} grid={grid} pagerParams={{ department: 30, mode: "month", month: "2027-03" }} />);

async function setCell(user, name, optionName) {
  await user.click(screen.getByRole("button", { name }));
  await user.click(await screen.findByRole("option", { name: optionName }));
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  saveRosterAction.mockResolvedValue({ saved: 2, cleared: 0, periods: [{ month: "2027-03-01", token: "tok-2" }] });
});

describe("RosterWorkspace", () => {
  it("asks to choose a department until a grid is given", () => {
    render(<RosterWorkspace departments={DEPARTMENTS} selected={{ ...SELECTED, departmentId: null }} grid={null} pagerParams={{}} />);
    expect(screen.getByText(/Choose a department and a month/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });

  it("an edit counts as one unsaved change, enables Save and Discard, and putting the saved value back clears it", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    expect(screen.getByRole("button", { name: /Save/ }).disabled).toBe(true);
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Save/ }).disabled).toBe(false);
    await setCell(user, "Emp No 1002, 2 Mar 2027: E", "— (empty)");
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
  });

  it("Save sends exactly the changed cells with the touched month's token, then clears the edits", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    await setCell(user, "Emp No 1001, 1 Mar 2027: M", "— (empty)");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(saveRosterAction).toHaveBeenCalledTimes(1));
    const payload = saveRosterAction.mock.calls[0][0];
    expect(payload.departmentId).toBe(30);
    expect(payload.tokens).toEqual({ "2027-03-01": "tok-1" });
    expect(payload.changes).toEqual(expect.arrayContaining([
      { employmentId: 2, date: "2027-03-02", shiftId: 8 },
      { employmentId: 1, date: "2027-03-01", shiftId: null },
    ]));
    expect(payload.changes).toHaveLength(2);
    await waitFor(() => expect(screen.getByText("No unsaved changes")).toBeTruthy());
    expect(toast.success).toHaveBeenCalled();
  });

  it("a month with no roster yet is saved with a null token", async () => {
    const user = userEvent.setup();
    renderWorkspace(makeGrid({ periods: [period({ status: "NONE", token: null, entryCount: 0 })] }));
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "M — Morning");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(saveRosterAction.mock.calls[0][0].tokens).toEqual({ "2027-03-01": null }));
  });

  it("a conflict keeps the edits and shows the message", async () => {
    saveRosterAction.mockResolvedValue({ __actionError: "The roster was changed by someone else. Reload and try again." });
    const user = userEvent.setup();
    renderWorkspace();
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Couldn't save the roster", "The roster was changed by someone else. Reload and try again."));
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
  });

  it("Discard drops the edits without calling the server", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    await user.click(screen.getByRole("button", { name: /Discard/ }));
    expect(screen.getByText("No unsaved changes")).toBeTruthy();
    expect(saveRosterAction).not.toHaveBeenCalled();
  });

  it("while edits are unsaved a pager link does not navigate and says to save first", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    const next = screen.getByRole("link", { name: /Next/ });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    next.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Save or discard your changes first.");
  });

  it("with no unsaved edits the pager link navigates normally", () => {
    renderWorkspace();
    const next = screen.getByRole("link", { name: /Next/ });
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    next.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it("shows Save only when some month can be edited (a locked month is read-only)", () => {
    renderWorkspace(makeGrid({ periods: [period({ canEdit: false, isLocked: true })] }));
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    expect(screen.getByText("Locked")).toBeTruthy();
  });

  it("tells the user that a department with sub-departments shows its direct staff only", () => {
    renderWorkspace(makeGrid({ department: { id: 30, name: "Nursing", organizationName: "Hospital", hasChildren: true } }));
    expect(screen.getByText(/Direct staff of Nursing only/)).toBeTruthy();
  });
});

describe("RosterWorkspace - publish and copy buttons", () => {
  it("shows Publish only for a period the actor can publish (the head), not for an incharge", () => {
    renderWorkspace(makeGrid({ periods: [period({ canPublish: false })] }));
    expect(screen.queryByRole("button", { name: /Publish/ })).toBeNull();
  });

  it("the head publishes: confirm dialog, then the action with the period's token", async () => {
    publishRosterAction.mockResolvedValue({ status: "PUBLISHED" });
    const user = userEvent.setup();
    renderWorkspace(makeGrid({ periods: [period({ canPublish: true })] }));
    await user.click(screen.getByRole("button", { name: /Publish/ }));
    expect(await screen.findByText("Publish March 2027?")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Publish" }).at(-1));
    await waitFor(() => expect(publishRosterAction).toHaveBeenCalledWith({ departmentId: 30, month: "2027-03-01", token: "tok-1" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("Publish is disabled while there are unsaved edits", async () => {
    const user = userEvent.setup();
    renderWorkspace(makeGrid({ periods: [period({ canPublish: true })] }));
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    expect(screen.getByRole("button", { name: /Publish/ }).disabled).toBe(true);
  });

  it("offers Copy from previous month for a whole month an actor can edit, disabled while dirty", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    const copy = screen.getByRole("button", { name: /Copy from previous month/ });
    expect(copy.disabled).toBe(false);
    await setCell(user, "Emp No 1002, 2 Mar 2027: empty", "E — Evening");
    expect(screen.getByRole("button", { name: /Copy from previous month/ }).disabled).toBe(true);
  });

  it("does not offer Copy in range mode, or for a month the actor cannot edit", () => {
    const { unmount } = renderWorkspace(makeGrid(), { ...SELECTED, mode: "range", from: "2027-03-01", to: "2027-03-03" });
    expect(screen.queryByRole("button", { name: /Copy from previous month/ })).toBeNull();
    unmount();
    renderWorkspace(makeGrid({ periods: [period({ canEdit: false })] }));
    expect(screen.queryByRole("button", { name: /Copy from previous month/ })).toBeNull();
  });

  it("Copy opens the dialog, which starts with a dry run", async () => {
    copyPreviousMonthAction.mockResolvedValue({ sourceMonth: "2027-02-01", filled: 3, skipped: { alreadyFilled: 0, notInDepartment: 0, shiftNotAllowed: 0, noSource: 0 }, token: null });
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: /Copy from previous month/ }));
    await waitFor(() => expect(copyPreviousMonthAction).toHaveBeenCalledWith({ departmentId: 30, month: "2027-03-01", dryRun: true }));
  });
});
