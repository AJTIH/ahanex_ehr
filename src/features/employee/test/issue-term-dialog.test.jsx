// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/employee/actions/employee-actions", () => ({ issueNextTermAction: vi.fn(), scheduleNextTermAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { issueNextTermAction, scheduleNextTermAction } = await import("@/features/employee/actions/employee-actions");
const { isChecked } = await import("../../../../test-support/dom.js");
const { campusToday } = await import("@/features/employee/rules/termRules");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { IssueTermDialog } = await import("@/features/employee/components/issue-term-dialog");

const contract = { id: 40, full_name: "Asha", employee_no: 310, emp_id: 7, stage: "CONTRACT", term_end: "2026-12-01", nextOptions: { renew: "CONTRACT", convert: "PERMANENT" } };
const closable = { ...contract, nextOptions: { renew: "CONTRACT", convert: "PERMANENT", close: true } };
const categories = [{ id: 3, name: "Contract", stage: "CONTRACT" }, { id: 4, name: "Permanent", stage: "PERMANENT" }];

beforeEach(() => {
  vi.clearAllMocks();
});

const open = async (employee = contract, props = {}) => {
  const user = userEvent.setup();
  render(<IssueTermDialog employee={employee} categories={categories} {...props} />);
  await user.click(screen.getByRole("button", { name: "Approve and issue next term" }));
  return user;
};

describe("IssueTermDialog", () => {
  it("says the term simply ends when nothing can follow it (trainee, NATS, permanent)", () => {
    render(<IssueTermDialog employee={{ ...contract, stage: "TRAINEE", nextOptions: { renew: null, convert: null } }} categories={categories} />);
    expect(screen.queryByRole("button", { name: "Approve and issue next term" })).toBeNull();
    expect(screen.getByText("Ends on its end date")).toBeTruthy();
  });

  it("explains that a new Emp No is issued, and proposes the day after the term ends as the start", async () => {
    await open();
    expect(screen.getByText(/issues a new Emp No/)).toBeTruthy();
    expect(screen.getByLabelText("Next term starts on").value).toBe("2026-12-02");
  });

  it("will not submit without a category", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Approve and issue" }));
    expect(await screen.findByText("Choose an employment category.")).toBeTruthy();
    expect(issueNextTermAction).not.toHaveBeenCalled();
  });

  it("shows the server's message when the term was already changed", async () => {
    issueNextTermAction.mockResolvedValue(actionError(errors.conflict("This term was already changed. Refresh and check.")));
    const user = await open({ ...contract, nextOptions: { renew: "CONTRACT", convert: null } });
    await user.click(screen.getByLabelText("Employment category"));
    await user.click(await screen.findByRole("option", { name: "Contract" }));
    await user.click(screen.getByRole("button", { name: "Approve and issue" }));
    await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "RENEW", categoryId: 3, termStart: "2026-12-02" }));
    expect(await screen.findByText("This term was already changed. Refresh and check.")).toBeTruthy();
  });

  describe("doing it on the start date automatically", () => {
    const OPTION = "Do it on the start date automatically";
    const future = { ...contract, term_end: "2099-01-01" }; // proposes 2099-01-02, after today

    it("is offered only when auto-renew is on and the start date is after today", async () => {
      await open(future, { autoRenewEnabled: true });
      expect(screen.getByRole("checkbox", { name: OPTION })).toBeTruthy();
    });

    it("is hidden when auto-renew is off", async () => {
      await open(future, { autoRenewEnabled: false });
      expect(screen.queryByRole("checkbox", { name: OPTION })).toBeNull();
    });

    it("is hidden when the start date is today or earlier", async () => {
      await open(contract, { autoRenewEnabled: true });
      fireEvent.change(screen.getByLabelText("Next term starts on"), { target: { value: campusToday() } });
      expect(screen.queryByRole("checkbox", { name: OPTION })).toBeNull();
      fireEvent.change(screen.getByLabelText("Next term starts on"), { target: { value: "2020-01-01" } });
      expect(screen.queryByRole("checkbox", { name: OPTION })).toBeNull();
      fireEvent.change(screen.getByLabelText("Next term starts on"), { target: { value: "2099-01-02" } });
      expect(screen.getByRole("checkbox", { name: OPTION })).toBeTruthy();
    });

    it("saves the approval to run on the start date when ticked, with the same fields", async () => {
      scheduleNextTermAction.mockResolvedValue({ ok: true, data: {} });
      const user = await open({ ...future, nextOptions: { renew: "CONTRACT", convert: null } }, { autoRenewEnabled: true });
      await user.click(screen.getByLabelText("Employment category"));
      await user.click(await screen.findByRole("option", { name: "Contract" }));
      await user.click(screen.getByRole("checkbox", { name: OPTION }));
      expect(isChecked(screen.getByRole("checkbox", { name: OPTION }))).toBe(true);
      await user.click(screen.getByRole("button", { name: "Approve and schedule" }));
      await waitFor(() => expect(scheduleNextTermAction).toHaveBeenCalledWith(40, { action: "RENEW", categoryId: 3, termStart: "2099-01-02" }));
      expect(issueNextTermAction).not.toHaveBeenCalled();
    });

    it("still issues the term at once when the option is not ticked", async () => {
      issueNextTermAction.mockResolvedValue({ ok: true, data: {} });
      const user = await open({ ...future, nextOptions: { renew: "CONTRACT", convert: null } }, { autoRenewEnabled: true });
      await user.click(screen.getByLabelText("Employment category"));
      await user.click(await screen.findByRole("option", { name: "Contract" }));
      await user.click(screen.getByRole("button", { name: "Approve and issue" }));
      await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "RENEW", categoryId: 3, termStart: "2099-01-02" }));
      expect(scheduleNextTermAction).not.toHaveBeenCalled();
    });
  });
});

describe("IssueTermDialog - close the contract, and sending for approval", () => {
  const openSend = async (employee, props = {}) => {
    const user = userEvent.setup();
    render(<IssueTermDialog employee={employee} categories={categories} approvalRequired {...props} />);
    await user.click(screen.getByRole("button", { name: props.triggerLabel ?? "Send for approval" }));
    return user;
  };
  const pick = async (user, label) => {
    await user.click(screen.getByLabelText(/What (was approved|to approve)/));
    await user.click(await screen.findByRole("option", { name: label }));
  };

  it("offers Close the contract as a third condition when the term can be closed, and not otherwise", async () => {
    const user = await open(closable);
    await user.click(screen.getByLabelText("What was approved"));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Renew for another term", "Convert to permanent", "Close the contract"]);
  });

  it("closing asks for no category and no start day, says when the contract ends, and sends only the condition", async () => {
    issueNextTermAction.mockResolvedValue({ ok: true });
    const user = await open(closable);
    await pick(user, "Close the contract");
    expect(screen.queryByLabelText("Employment category")).toBeNull();
    expect(screen.queryByLabelText("Next term starts on")).toBeNull();
    expect(screen.getByText(/The contract ends on/).textContent).toMatch(/2026-12-01/);
    await user.click(screen.getByRole("button", { name: "Close the contract" }));
    await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "CLOSE" }));
  });

  it("with approval required the button and the submit say Send for approval, and the same fields go to the action", async () => {
    issueNextTermAction.mockResolvedValue({ pendingApproval: true, requestNo: 12 });
    const user = await openSend({ ...closable, nextOptions: { renew: "CONTRACT", convert: null, close: true } });
    expect(screen.getByText(/goes to the approval workflow/)).toBeTruthy();
    await user.click(screen.getByLabelText("Employment category"));
    await user.click(await screen.findByRole("option", { name: "Contract" }));
    await user.click(screen.getAllByRole("button", { name: "Send for approval" }).at(-1));
    await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "RENEW", categoryId: 3, termStart: "2026-12-02" }));
  });

  it("sending a closure for approval sends the condition only", async () => {
    issueNextTermAction.mockResolvedValue({ pendingApproval: true, requestNo: 13 });
    const user = await openSend(closable);
    await pick(user, "Close the contract");
    await user.click(screen.getAllByRole("button", { name: "Send for approval" }).at(-1));
    await waitFor(() => expect(issueNextTermAction).toHaveBeenCalledWith(40, { action: "CLOSE" }));
  });

  it("shows the server's 'No workflow created' message and keeps the dialog open", async () => {
    issueNextTermAction.mockResolvedValue(actionError(errors.validation("No workflow created for Contract renewal.")));
    const user = await openSend(closable);
    await pick(user, "Close the contract");
    await user.click(screen.getAllByRole("button", { name: "Send for approval" }).at(-1));
    expect(await screen.findByText(/No workflow created for Contract renewal/)).toBeTruthy();
  });

  it("the button that opens it can be worded for the employee screen, and is the main-colored one with the send icon", async () => {
    render(<IssueTermDialog employee={closable} categories={categories} approvalRequired triggerLabel="Send for approval - contract renewal" />);
    const button = screen.getByRole("button", { name: "Send for approval - contract renewal" });
    expect(button.querySelector("svg")).toBeTruthy(); // the send icon, like the probation button
    expect(button.className).not.toContain("border-input"); // not the outline style
  });

  it("does not offer to run it on the start date while approval is required", async () => {
    const future = { ...closable, term_end: "2099-01-01" };
    await openSend(future, { autoRenewEnabled: true });
    expect(screen.queryByRole("checkbox", { name: "Do it on the start date automatically" })).toBeNull();
  });
});
