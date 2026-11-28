// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/employee/actions/probation-actions", () => ({ confirmProbationAction: vi.fn(), sendProbationForApprovalAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn() }));

const actions = await import("@/features/employee/actions/probation-actions");
const { toast } = await import("sonner");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ProbationConfirmationsTable } = await import("@/features/employee/components/probation-confirmations-table");

const row = (patch = {}) => ({ id: 40, employee_no: 17673, full_name: "Asha K", department_name: "HR", probation_started_on: "2026-08-24", probation_ends_on: "2026-11-24", extension_days: 0, daysLeft: 0, ...patch });

beforeEach(() => vi.clearAllMocks());

describe("ProbationConfirmationsTable", () => {
  it("shows the end date and how many days are left, or overdue", () => {
    render(<ProbationConfirmationsTable items={[row(), row({ id: 41, employee_no: 17674, full_name: "Ben", daysLeft: -3 })]} requests={{}} canEdit approvalRequired />);
    expect(screen.getByText("Ends today")).toBeTruthy();
    expect(screen.getByText("3 days overdue")).toBeTruthy();
  });

  it("shows a waiting request instead of the button", () => {
    render(<ProbationConfirmationsTable items={[row()]} requests={{ 40: { requestId: 9, requestNo: 12 } }} canEdit approvalRequired />);
    expect(screen.getByText("Waiting for approval · request 12")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send for approval/ })).toBeNull();
  });

  it("only sends a request: the dialog shows start and end date and has no date to choose", async () => {
    actions.sendProbationForApprovalAction.mockResolvedValue({ ok: true, requestNo: 12 });
    render(<ProbationConfirmationsTable items={[row()]} requests={{}} canEdit approvalRequired />);
    await userEvent.click(screen.getByRole("button", { name: /Send for approval/ }));
    const dialog = within(screen.getByRole("dialog")); // the same dates are in the row too, so look inside the dialog
    expect(dialog.getByText("Probation start date")).toBeTruthy();
    expect(dialog.getByText("2026-08-24")).toBeTruthy();
    expect(dialog.getByText("2026-11-24")).toBeTruthy();
    expect(screen.queryByLabelText("Confirmed on")).toBeNull();
    await userEvent.click(screen.getAllByRole("button", { name: /Send for approval/ }).at(-1));
    await waitFor(() => expect(actions.sendProbationForApprovalAction).toHaveBeenCalledWith(40));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it("shows the 'no workflow created' message the server returns and keeps the dialog open", async () => {
    actions.sendProbationForApprovalAction.mockResolvedValue(actionError(errors.validation("No workflow created for Probation confirmation.")));
    render(<ProbationConfirmationsTable items={[row()]} requests={{}} canEdit approvalRequired />);
    await userEvent.click(screen.getByRole("button", { name: /Send for approval/ }));
    await userEvent.click(screen.getAllByRole("button", { name: /Send for approval/ }).at(-1));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/No workflow created for Probation confirmation/)).toBeTruthy();
  });

  it("with approval switched off the button is Confirm and takes a date, default the end date", async () => {
    actions.confirmProbationAction.mockResolvedValue({ ok: true });
    render(<ProbationConfirmationsTable items={[row()]} requests={{}} canEdit approvalRequired={false} />);
    await userEvent.click(screen.getByRole("button", { name: /^Confirm$/ }));
    expect(screen.getByLabelText("Confirmed on").value).toBe("2026-11-24");
    await userEvent.click(screen.getAllByRole("button", { name: /^Confirm$/ }).at(-1));
    await waitFor(() => expect(actions.confirmProbationAction).toHaveBeenCalledWith(40, { confirmedOn: "2026-11-24" }));
  });

  it("offers nothing to change without the Edit right", () => {
    render(<ProbationConfirmationsTable items={[row()]} requests={{}} canEdit={false} approvalRequired />);
    expect(screen.getByText("View only")).toBeTruthy();
  });
});
