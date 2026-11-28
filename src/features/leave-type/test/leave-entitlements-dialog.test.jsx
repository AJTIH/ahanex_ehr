// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/leave-type/actions/leave-type-actions", () => ({ getLeaveEntitlementsAction: vi.fn(), saveLeaveEntitlementsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { getLeaveEntitlementsAction, saveLeaveEntitlementsAction } = await import("@/features/leave-type/actions/leave-type-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { LeaveEntitlementsDialog } = await import("@/features/leave-type/components/leave-entitlements-dialog");

const blank = { daysPerYear: 0, creditMode: "NONE", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false, note: null };
const data = {
  leaveType: { id: 7, code: "CL", name: "Casual" },
  updatedAt: "2026-11-22T10:00:00.000Z",
  rows: [
    { employmentCategoryId: 3, categoryName: "Permanent", stage: "PERMANENT", ...blank, daysPerYear: 12, creditMode: "MONTHLY", lapsesAtYearEnd: true },
    { employmentCategoryId: 4, categoryName: "Contract", stage: "CONTRACT", ...blank },
    { employmentCategoryId: 5, categoryName: "Trainee", stage: "TRAINEE", ...blank },
  ],
};
const leaveType = { id: 7, name: "Casual" };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  getLeaveEntitlementsAction.mockResolvedValue(data);
});

async function openDialog(user, props = { canManage: true }) {
  render(<LeaveEntitlementsDialog leaveType={leaveType} {...props} />);
  await user.click(screen.getByRole("button", { name: "Entitlements of Casual" }));
  await screen.findByText("Permanent");
  // The rows are shown while the load transition may still be settling: Save is disabled until it has.
  if (props.canManage !== false) await waitFor(() => expect(screen.getByRole("button", { name: "Save entitlements" }).disabled).toBe(false));
}

describe("LeaveEntitlementsDialog", () => {
  it("loads when opened and shows one block per active employment category", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    expect(getLeaveEntitlementsAction).toHaveBeenCalledWith(7);
    expect(screen.getAllByLabelText("Days per year")).toHaveLength(3);
    expect(screen.getAllByLabelText("Credit mode")).toHaveLength(3);
    expect(screen.getAllByLabelText("Lapses at year end")).toHaveLength(3);
    expect(screen.getAllByLabelText("Excludes ESI")).toHaveLength(3);
    expect(screen.getAllByLabelText("Maximum balance")).toHaveLength(3);
    expect(screen.getAllByLabelText("Minimum service (months)")).toHaveLength(3);
    expect(screen.getAllByLabelText("Note")).toHaveLength(3);
    expect(screen.getAllByLabelText("Days per year")[0].value).toBe("12");
  });

  it("posts all rows in one save with the token it loaded, and closes", async () => {
    saveLeaveEntitlementsAction.mockResolvedValue({ updatedAt: "2026-11-22T10:05:00.000Z", changed: 1 });
    const user = userEvent.setup();
    await openDialog(user);
    const days = screen.getAllByLabelText("Days per year")[1];
    await user.clear(days);
    await user.type(days, "7.5");
    await user.click(screen.getByRole("button", { name: "Save entitlements" }));
    await waitFor(() => expect(saveLeaveEntitlementsAction).toHaveBeenCalledTimes(1));
    const [id, payload] = saveLeaveEntitlementsAction.mock.calls[0];
    expect(id).toBe(7);
    expect(payload.expectedUpdatedAt).toBe("2026-11-22T10:00:00.000Z");
    expect(payload.rows).toHaveLength(3);
    expect(payload.rows[1]).toMatchObject({ employmentCategoryId: 4, daysPerYear: 7.5, maxBalance: null, note: "" });
    expect(notifySaved).toHaveBeenCalled();
  });

  it("does not post when a value is out of range and says which category", async () => {
    const user = userEvent.setup();
    await openDialog(user);
    const days = screen.getAllByLabelText("Days per year")[0];
    await user.clear(days);
    await user.type(days, "366.5");
    await user.click(screen.getByRole("button", { name: "Save entitlements" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Permanent");
    expect(saveLeaveEntitlementsAction).not.toHaveBeenCalled();
  });

  it("shows a stale-save refusal with a Reload button that loads again", async () => {
    saveLeaveEntitlementsAction.mockResolvedValue(actionError(errors.conflict("The entitlements were changed by someone else. Reload and try again.")));
    const user = userEvent.setup();
    await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Save entitlements" }));
    expect((await screen.findByRole("alert")).textContent).toContain("changed by someone else");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(getLeaveEntitlementsAction).toHaveBeenCalledTimes(2));
  });

  it("has no Save button without the Edit right", async () => {
    const user = userEvent.setup();
    await openDialog(user, { canManage: false });
    expect(screen.queryByRole("button", { name: "Save entitlements" })).toBeNull();
  });
});
