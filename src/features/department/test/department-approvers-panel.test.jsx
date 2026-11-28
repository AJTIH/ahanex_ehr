// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/department/actions/department-actions", () => ({
  addDepartmentApproverAction: vi.fn(async () => ({ id: 9 })),
  endDepartmentApproverAction: vi.fn(async () => ({ ok: true })),
  switchOffDepartmentApproverAction: vi.fn(async () => ({ ok: true })),
}));

const actions = await import("@/features/department/actions/department-actions");
const { DepartmentApproversPanel } = await import("@/features/department/components/department-approvers-panel");

const row = (patch) => ({ id: 1, approver_kind: "INCHARGE", user_id: 5, user_name: "Bindu", source_department_id: null, source_department_name: null, effective_from: "2026-11-01", effective_to: null, is_active: 1, note: null, state: "IN_FORCE", ...patch });
const view = (patch = {}) => ({
  department: { id: 31, name: "Billing" },
  today: "2026-11-23",
  rows: [row(), row({ id: 2, approver_kind: "HEAD", user_id: null, user_name: null, source_department_id: 30, source_department_name: "Accounts" }), row({ id: 3, state: "ENDED", effective_to: "2026-10-31" })],
  departments: [{ id: 30, name: "Accounts · Hospital" }],
  people: [{ id: 5, name: "Bindu", username: "bindu" }],
  canManage: true,
  canChoosePeople: true,
  ...patch,
});

beforeEach(() => vi.clearAllMocks());

describe("DepartmentApproversPanel (OQ14)", () => {
  it("lists heads and incharges with dates and state; a pointer reads as 'Head of <department>'", () => {
    render(<DepartmentApproversPanel view={view()} />);
    expect(screen.getByText("Head of Accounts")).toBeTruthy();
    expect(screen.getAllByText("In force")).toHaveLength(2);
    expect(screen.getByText("Ended")).toBeTruthy();
  });

  it("offers no buttons without the edit right", () => {
    render(<DepartmentApproversPanel view={view({ canManage: false })} />);
    expect(screen.queryByRole("button", { name: "Add an approver" })).toBeNull();
    expect(screen.queryByRole("button", { name: /End/ })).toBeNull();
  });

  it("adds an incharge with a start date; checks the person first", async () => {
    const user = userEvent.setup();
    render(<DepartmentApproversPanel view={view()} />);
    await user.click(screen.getByRole("button", { name: "Add an approver" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(within(dialog).getByText("Choose the person.")).toBeTruthy();
    expect(actions.addDepartmentApproverAction).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText("Person"), "Bin");
    await user.click(await screen.findByRole("button", { name: /Bindu/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(actions.addDepartmentApproverAction).toHaveBeenCalledWith(31, expect.objectContaining({ kind: "INCHARGE", target: "PERSON", userId: "5", effectiveFrom: "2026-11-23" })));
  });
});
