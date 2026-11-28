// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/features/employee/actions/employee-actions", () => ({ issueNextTermAction: vi.fn(), scheduleNextTermAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/employee/actions/probation-actions", () => ({ recordProbationReviewAction: vi.fn(), extendProbationAction: vi.fn(), confirmProbationAction: vi.fn(), sendProbationForApprovalAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const actions = await import("@/features/employee/actions/probation-actions");
const { issueNextTermAction } = await import("@/features/employee/actions/employee-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { ProbationPanel } = await import("@/features/employee/components/probation-panel");

const probation = (patch = {}) => ({
  startedOn: "2026-06-01",
  baseDays: 180,
  extensionDays: 0,
  extensionReason: null,
  extensionNote: null,
  endsOn: "2026-11-27",
  midReview: { from: "2026-08-24", to: "2026-09-03", doneOn: null },
  finalReview: { from: "2026-10-23", to: "2026-11-02", doneOn: null },
  confirmedOn: null,
  autoConfirmed: false,
  status: "IN_PROGRESS",
  ...patch,
});

beforeEach(() => vi.clearAllMocks());

describe("ProbationPanel", () => {
  it("shows the dates, the review windows and the status", () => {
    render(<ProbationPanel employeeId={40} probation={probation()} canEdit />);
    expect(screen.getByText("In progress")).toBeTruthy();
    expect(screen.getByText("2026-11-27")).toBeTruthy();
    expect(screen.getByText("Due 2026-08-24 to 2026-09-03")).toBeTruthy();
    expect(screen.getByText("Due 2026-10-23 to 2026-11-02")).toBeTruthy();
  });

  it("shows a review that was done, and the extension in the end date", () => {
    render(<ProbationPanel employeeId={40} probation={probation({ extensionDays: 30, midReview: { from: "a", to: "b", doneOn: "2026-08-30" } })} canEdit />);
    expect(screen.getByText("Done on 2026-08-30")).toBeTruthy();
    expect(screen.getByText(/extended by 30 days/)).toBeTruthy();
  });

  it("hides the actions without the Edit right and after confirmation", () => {
    const { unmount } = render(<ProbationPanel employeeId={40} probation={probation()} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Extend probation" })).toBeNull();
    unmount();
    render(<ProbationPanel employeeId={40} probation={probation({ status: "CONFIRMED", confirmedOn: "2026-11-20" })} canEdit />);
    expect(screen.queryByRole("button", { name: "Confirm employee" })).toBeNull();
    expect(screen.getByText("Confirmed on")).toBeTruthy();
  });

  it("says when the probation was confirmed by the system with no review", () => {
    const { unmount } = render(<ProbationPanel employeeId={40} probation={probation({ status: "CONFIRMED", confirmedOn: "2026-11-27", autoConfirmed: true })} canEdit />);
    expect(screen.getByText("Auto-confirmed on 2026-11-27 (no review recorded)")).toBeTruthy();
    unmount();
    render(<ProbationPanel employeeId={40} probation={probation({ status: "CONFIRMED", confirmedOn: "2026-11-27" })} canEdit />);
    expect(screen.queryByText(/Auto-confirmed/)).toBeNull();
  });

  it("extends with the number of days and the reason as typed", async () => {
    actions.extendProbationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<ProbationPanel employeeId={40} probation={probation()} canEdit />);
    await user.click(screen.getByRole("button", { name: "Extend probation" }));
    await user.type(screen.getByLabelText("Days to extend"), "30");
    await user.click(screen.getByLabelText("Reason"));
    await user.click(await screen.findByRole("option", { name: "Training or induction not yet complete" }));
    await user.type(screen.getByLabelText("Note (optional)"), "Needs more time");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.extendProbationAction).toHaveBeenCalledWith(40, { days: 30, reasonCode: "TRAINING_PENDING", note: "Needs more time" }));
  });

  it("shows the server's refusal and keeps the dialog open", async () => {
    actions.extendProbationAction.mockResolvedValue(actionError(errors.validation("Probation can be extended by at most 60 days in all (30 already used).")));
    const user = userEvent.setup();
    render(<ProbationPanel employeeId={40} probation={probation({ extensionDays: 30 })} canEdit />);
    await user.click(screen.getByRole("button", { name: "Extend probation" }));
    await user.type(screen.getByLabelText("Days to extend"), "31");
    await user.click(screen.getByLabelText("Reason"));
    await user.click(await screen.findByRole("option", { name: "Other" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/at most 60 days in all/)).toBeTruthy();
    expect(screen.getByLabelText("Days to extend")).toBeTruthy();
  });

  it("confirms on the chosen day", async () => {
    actions.confirmProbationAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<ProbationPanel employeeId={40} probation={probation()} canEdit />);
    await user.click(screen.getByRole("button", { name: "Confirm employee" }));
    await user.type(screen.getByLabelText("Confirmed on"), "2026-11-20");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.confirmProbationAction).toHaveBeenCalledWith(40, { confirmedOn: "2026-11-20" }));
  });

  describe("when approval is required", () => {
    const required = (extra = {}) => render(<ProbationPanel employeeId={40} employee={{ name: "Asha K", empNo: 310 }} probation={probation()} canEdit approvalRequired {...extra} />);

    it("locks Record a review, Extend probation and Confirm employee, and enables only Send for approval - probation", () => {
      required();
      for (const name of ["Record a review", "Extend probation", "Confirm employee"]) expect(screen.getByRole("button", { name }).disabled).toBe(true);
      expect(screen.getByRole("button", { name: "Send for approval - probation" }).disabled).toBe(false);
    });

    it("shows the start date, end date and days left in the send dialog, and sends with no date to type", async () => {
      actions.sendProbationForApprovalAction.mockResolvedValue({ ok: true, requestNo: 12 });
      const user = userEvent.setup();
      required();
      await user.click(screen.getByRole("button", { name: "Send for approval - probation" }));
      expect(screen.getByText("Probation start date")).toBeTruthy();
      expect(screen.getAllByText("2026-06-01").length).toBeGreaterThan(0);
      expect(screen.queryByLabelText("Confirmed on")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Send for approval" }));
      await waitFor(() => expect(actions.sendProbationForApprovalAction).toHaveBeenCalledWith(40));
    });

    it("shows the server's 'no workflow created' message in the dialog", async () => {
      actions.sendProbationForApprovalAction.mockResolvedValue(actionError(errors.validation("No workflow created for Probation confirmation.")));
      const user = userEvent.setup();
      required();
      await user.click(screen.getByRole("button", { name: "Send for approval - probation" }));
      await user.click(screen.getByRole("button", { name: "Send for approval" }));
      expect(await screen.findByText(/No workflow created for Probation confirmation/)).toBeTruthy();
    });

    it("shows the waiting request instead of the send button", () => {
      required({ openRequest: { requestNo: 12 } });
      expect(screen.getByText("Waiting for approval · request 12")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Send for approval - probation" })).toBeNull();
    });
  });

  describe("the Contract and Probation cards", () => {
    const term = (patch = {}) => ({ stage: "CONTRACT", categoryName: "Contract", termStart: "2026-08-24", termEnd: "2027-08-23", status: "ACTIVE", ...patch });

    it("shows a Contract card and a Probation card inside one panel, each with its own due date and days left", () => {
      render(<ProbationPanel employeeId={40} probation={probation({ endsOn: "2026-12-04" })} term={term()} today="2026-11-24" canEdit />);
      expect(screen.getByText("Contract and probation")).toBeTruthy(); // the panel title
      const contract = within(screen.getByRole("region", { name: "Contract" }));
      expect(contract.getByText("2027-08-23")).toBeTruthy();
      expect(contract.getByText("272 days to go")).toBeTruthy();
      expect(contract.getByText("Due for renewal on")).toBeTruthy();
      const prob = within(screen.getByRole("region", { name: "Probation" }));
      expect(prob.getByText("2026-12-04")).toBeTruthy();
      expect(prob.getByText("10 days to go")).toBeTruthy();
      expect(prob.getByText("In progress")).toBeTruthy();
    });

    it("colors each card by its own due date: amber probation beside a green contract", () => {
      render(<ProbationPanel employeeId={40} probation={probation({ endsOn: "2026-12-04" })} term={term()} today="2026-11-24" canEdit />);
      expect(screen.getByRole("region", { name: "Probation" }).className).toContain("border-l-warning");
      expect(screen.getByRole("region", { name: "Contract" }).className).toContain("border-l-success");
    });

    it("turns the probation card red when it is over and not confirmed", () => {
      render(<ProbationPanel employeeId={40} probation={probation({ status: "OVERDUE", endsOn: "2026-11-20" })} term={term()} today="2026-11-24" canEdit />);
      const card = screen.getByRole("region", { name: "Probation" });
      expect(card.className).toContain("border-l-destructive");
      expect(within(card).getByText("4 days overdue")).toBeTruthy();
    });

    it("shows only the Contract card when there is no probation, and only the Probation card for a permanent term", () => {
      const { unmount } = render(<ProbationPanel employeeId={40} probation={null} term={term()} today="2026-11-24" canEdit />);
      expect(screen.getByRole("heading", { name: "Contract" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Probation" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Confirm employee" })).toBeNull(); // nothing to confirm
      unmount();
      render(<ProbationPanel employeeId={40} probation={probation()} term={term({ stage: "PERMANENT", termEnd: null })} today="2026-11-24" canEdit />);
      expect(screen.queryByRole("region", { name: "Contract" })).toBeNull();
      expect(screen.getByRole("heading", { name: "Probation" })).toBeTruthy();
    });

    it("keeps the green 'confirmed' look once confirmed, with the actions gone", () => {
      render(<ProbationPanel employeeId={40} probation={probation({ status: "CONFIRMED", confirmedOn: "2026-11-20" })} term={term()} today="2026-11-24" canEdit />);
      expect(screen.getByRole("region", { name: "Probation" }).className).toContain("border-l-success");
      expect(screen.queryByRole("button", { name: "Confirm employee" })).toBeNull();
    });
  });

  describe("the Contract card's send button", () => {
    const term = (patch = {}) => ({ stage: "CONTRACT", categoryName: "Contract", termStart: "2026-08-24", termEnd: "2027-08-23", status: "ACTIVE", ...patch });
    const categories = [{ id: 3, name: "Contract", stage: "CONTRACT" }, { id: 4, name: "Permanent", stage: "PERMANENT" }];
    const withRenewal = (renewal, props = {}) =>
      render(<ProbationPanel employeeId={40} employee={{ name: "Asha K", empNo: 310 }} probation={null} term={term()} today="2026-11-24" canEdit renewal={renewal} {...props} />);

    it("shows 'Send for approval - contract renewal' on the Contract card, like the probation button, when approval is required", () => {
      withRenewal({ categories, approvalRequired: true, openRequest: null });
      const button = within(screen.getByRole("region", { name: "Contract" })).getByRole("button", { name: "Send for approval - contract renewal" });
      expect(button.querySelector("svg")).toBeTruthy(); // the send icon
    });

    it("opens the same choices as Renewal / Confirmation: renew, convert or close, and sends the condition", async () => {
      issueNextTermAction.mockResolvedValue({ pendingApproval: true, requestNo: 12 });
      const user = userEvent.setup();
      withRenewal({ categories, approvalRequired: true, openRequest: null });
      await user.click(screen.getByRole("button", { name: "Send for approval - contract renewal" }));
      await user.click(screen.getByLabelText("What to approve"));
      expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Renew for another term", "Convert to permanent", "Close the contract"]);
      await user.click(screen.getByRole("option", { name: "Close the contract" }));
      await user.click(screen.getAllByRole("button", { name: "Send for approval" }).at(-1));
      await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "CLOSE" }));
    });

    it("shows the waiting request instead of the button", () => {
      withRenewal({ categories, approvalRequired: true, openRequest: { requestNo: 12 } });
      expect(within(screen.getByRole("region", { name: "Contract" })).getByText("Waiting for approval · request 12")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Send for approval - contract renewal" })).toBeNull();
    });

    it("says 'Renew, convert or close' when approval is not required, and shows no button without the renewal right", () => {
      const { unmount } = withRenewal({ categories, approvalRequired: false, openRequest: null });
      expect(screen.getByRole("button", { name: "Renew, convert or close" })).toBeTruthy();
      unmount();
      withRenewal(null);
      expect(screen.queryByRole("button", { name: /contract renewal|Renew, convert or close/ })).toBeNull();
    });
  });

  it("when approval is not required the three actions are live and there is no send button", () => {
    render(<ProbationPanel employeeId={40} probation={probation()} canEdit approvalRequired={false} />);
    for (const name of ["Record a review", "Extend probation", "Confirm employee"]) expect(screen.getByRole("button", { name }).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Send for approval - probation" })).toBeNull();
  });
});
