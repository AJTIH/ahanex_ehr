// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("@/features/leave-balance/actions/leave-credit-actions", () => ({ previewLeaveCreditsAction: vi.fn(), postLeaveCreditsAction: vi.fn() }));
vi.mock("@/features/leave-balance/actions/leave-credit-lookup-actions", () => ({ findCreditEmployeeAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { previewLeaveCreditsAction, postLeaveCreditsAction } = await import("@/features/leave-balance/actions/leave-credit-actions");
const { findCreditEmployeeAction } = await import("@/features/leave-balance/actions/leave-credit-lookup-actions");
const { ProcessCreditsPanel } = await import("@/features/leave-balance/components/process-credits-panel");

const TODAY = "2027-03-15";
const organizations = [{ id: 3, name: "Hospital" }];
const departments = [{ id: 30, name: "Nursing", organizationId: 3 }];
const categories = [{ id: 5, name: "Permanent" }];

const credit = (day, patch = {}) => ({ leaveTypeId: 7, code: "CL", days: "1.0", entryKind: "CREDIT", effectiveOn: day, ...patch });
const person = (n, patch = {}) => ({ employmentId: 100 + n, empNo: 1000 + n, fullName: `Person ${n}`, rows: [], skipped: [], ...patch });
const resultOf = (employees, totals = {}) => ({
  asOf: TODAY,
  employees,
  totals: { employees: employees.length, rows: employees.reduce((sum, e) => sum + e.rows.length, 0), days: "0.0", alreadyCredited: 0, ...totals },
  failed: [],
});

// Anu: two credits. Meera: one credit and one skipped type. Joseph: nothing, one reason. -> 2 employees with credits, 3 entries, 3.0 days.
const STORY = () =>
  resultOf(
    [
      person(1, { fullName: "Anu Thomas", rows: [credit("2027-01-20"), credit("2027-02-20")] }),
      person(2, { fullName: "Meera Nair", rows: [credit("2027-03-01")], skipped: [{ code: "ML", reason: "BELOW_MIN_SERVICE", onDate: "2027-03-01" }] }),
      person(3, { fullName: "Joseph Mathew", skipped: [{ code: "CL", reason: "AT_MAX_BALANCE", onDate: "2027-03-01" }] }),
    ],
    { days: "3.0" },
  );

const POSTED = { asOf: TODAY, employees: 3, rows: 3, days: "3.0", alreadyCredited: 0, failed: [] };

// A summary tile is <div><dd>value</dd><dt>label</dt><dd>note</dd></div>: the text of the div, found through its label.
const tileText = (label) => screen.getByText(label).parentElement.textContent;
const postStatus = () => screen.getByRole("status").textContent;

// A planned credit is a chip whose text is split into spans (name, coloured quantity, detail): found by the text of its list item.
const chip = (text) => screen.getByText((_, element) => element.tagName === "LI" && element.textContent === text);
const noChip = (text) => screen.queryByText((_, element) => element.tagName === "LI" && element.textContent === text);

const postButton = () => screen.getByRole("button", { name: "Post credits" });
const previewButton = () => screen.getByRole("button", { name: "Preview" });

function setup(props = {}) {
  render(<ProcessCreditsPanel organizations={organizations} departments={departments} categories={categories} accrualStartDate="2027-01-01" today={TODAY} {...props} />);
  return userEvent.setup();
}

async function previewWith(user, result) {
  previewLeaveCreditsAction.mockResolvedValue(result);
  await user.click(previewButton());
  await screen.findByRole("region", { name: "Preview" });
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ProcessCreditsPanel: Post is open only for the previewed inputs", () => {
  it("has Post disabled before any preview", () => {
    setup();
    expect(isDisabled(postButton())).toBe(true);
    expect(previewLeaveCreditsAction).not.toHaveBeenCalled();
  });

  it("previews with the as-of date (today by default) and then enables Post", async () => {
    const user = setup();
    await previewWith(user, STORY());
    expect(previewLeaveCreditsAction).toHaveBeenCalledWith(expect.objectContaining({ asOf: TODAY }));
    expect(isDisabled(postButton())).toBe(false);
  });

  it("closes Post again, and drops the stale table, when the as-of date changes", async () => {
    const user = setup();
    await previewWith(user, STORY());
    fireEvent.change(screen.getByLabelText("As of"), { target: { value: "2027-03-10" } });
    expect(isDisabled(postButton())).toBe(true);
    expect(screen.queryByRole("region", { name: "Preview" })).toBeNull();
  });

  it("closes Post again when an Emp No is typed", async () => {
    const user = setup();
    await previewWith(user, STORY());
    await user.type(screen.getByLabelText("One employee (Emp No)"), "1");
    expect(isDisabled(postButton())).toBe(true);
  });

  it("keeps Post closed when the preview has nothing to post, and says so", async () => {
    const user = setup();
    await previewWith(user, resultOf([person(1, { skipped: [{ code: "CL", reason: "AT_MAX_BALANCE", onDate: "2027-03-01" }] })]));
    expect(isDisabled(postButton())).toBe(true);
    expect(screen.getByText("Nothing to post for this scope and date.")).toBeTruthy();
  });

  it("says beside Post what to do first, then exactly what Post will write", async () => {
    const user = setup();
    expect(screen.getByText("The preview appears here")).toBeTruthy();
    expect(postStatus()).toContain("Run a preview first. Nothing is written until you post.");
    await previewWith(user, STORY());
    expect(postStatus()).toContain("Ready: 3 entries, 3.0 days, for 2 employees.");
    expect(screen.queryByText("The preview appears here")).toBeNull();
  });

  it("tells that the scope or date changed when a preview no longer matches the inputs", async () => {
    const user = setup();
    await previewWith(user, STORY());
    fireEvent.change(screen.getByLabelText("As of"), { target: { value: "2027-03-10" } });
    expect(postStatus()).toContain("The scope or date changed. Run Preview again to post.");
  });

  it("says nothing is to be posted when the preview has no entries", async () => {
    const user = setup();
    await previewWith(user, resultOf([person(1, { skipped: [{ code: "CL", reason: "AT_MAX_BALANCE", onDate: "2027-03-01" }] })]));
    expect(postStatus()).toContain("Nothing to post.");
  });

  it("does not offer Preview without an as-of date", async () => {
    setup();
    fireEvent.change(screen.getByLabelText("As of"), { target: { value: "" } });
    expect(isDisabled(previewButton())).toBe(true);
    expect(screen.getByText("Enter the as-of date.")).toBeTruthy();
  });
});

describe("ProcessCreditsPanel: the preview table", () => {
  it("shows each employee by Emp No and name, one line per planned credit, and the reason for what is not credited", async () => {
    const user = setup();
    await previewWith(user, STORY());
    expect(screen.getByText("1001")).toBeTruthy();
    expect(screen.getByText("Anu Thomas")).toBeTruthy();
    // Anu's two credits of one leave type are one chip (total days, how many, first and last day); Meera's single credit reads as one row.
    expect(chip("CL +2.0 · 2 entries, 20 Jan 2027 – 20 Feb 2027")).toBeTruthy();
    expect(noChip("CL +1.0 on 20 Jan 2027")).toBeNull();
    expect(chip("CL +1.0 on 1 Mar 2027")).toBeTruthy();
    expect(screen.getByText("ML: Not enough service yet")).toBeTruthy();
    expect(screen.getByText("CL: At the maximum balance")).toBeTruthy();
    // The totals are four tiles: each value sits with its label.
    expect(tileText("Employees checked")).toBe("3Employees checked");
    expect(tileText("With credits")).toBe("2With credits");
    expect(tileText("Entries to write")).toBe("3Entries to write");
    expect(tileText("Days credited")).toBe("3.0Days credited");
  });

  it("notes on the entries tile how many leave types were already credited", async () => {
    const user = setup();
    await previewWith(user, resultOf([person(1, { rows: [credit("2027-03-01")] })], { days: "1.0", alreadyCredited: 2 }));
    expect(tileText("Entries to write")).toBe("1Entries to write2 already credited");
  });

  it("shows the credited quantity in its own colour: credit, lapse and carried forward each have one, and the sign stays", async () => {
    const user = setup();
    const rows = [credit("2027-01-20"), credit("2027-01-21", { leaveTypeId: 8, code: "EL", days: "-12.0", entryKind: "LAPSE" }), credit("2027-01-22", { leaveTypeId: 9, code: "PL", days: "3.0", entryKind: "CARRY_FORWARD" })];
    await previewWith(user, resultOf([person(1, { rows })]));
    const colour = (text) => screen.getByText(text).className;
    expect(colour("+1.0")).toMatch(/success/);
    expect(colour("-12.0")).toMatch(/destructive/);
    expect(colour("+3.0")).toMatch(/warning/);
  });

  it("keeps a row short: leave types with the same reason share one line, and credits sit side by side", async () => {
    const user = setup();
    const skipped = ["CL", "SL", "ML"].map((code) => ({ code, reason: "BELOW_MIN_SERVICE", onDate: "2027-03-01" }));
    await previewWith(user, resultOf([person(1, { fullName: "Anu Thomas", rows: [credit("2027-01-20"), credit("2027-02-20", { leaveTypeId: 8, code: "SL" })], skipped })]));
    expect(screen.getByText("CL, SL, ML: Not enough service yet")).toBeTruthy();
    expect(screen.getAllByText("Not enough service yet", { exact: false })).toHaveLength(1);
    const chips = chip("CL +1.0 on 20 Jan 2027").closest("ul");
    expect(chips.children).toHaveLength(2); // one chip per leave type
    expect(chips.className).toContain("flex-wrap");
  });

  it("labels the totals as days credited and the internal Emp ID is never a column", async () => {
    const user = setup();
    await previewWith(user, STORY());
    expect(screen.queryByText(/Emp ID/i)).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Emp No" })).toBeTruthy();
  });

  it("renders a sentence for every reason code, an unknown code as 'Not credited', and never the statutory or personal wording", async () => {
    const user = setup();
    const reasons = ["BEFORE_ACCRUAL_START", "CATEGORY_NOT_ALLOWED", "NOT_A_CREDIT_MODE", "BELOW_MIN_SERVICE", "AT_MAX_BALANCE", "DOCTORS_ONLY", "INACTIVE_TYPE", "NOT_ELIGIBLE", "SOMETHING_NEW"];
    await previewWith(user, resultOf([person(1, { skipped: reasons.map((reason) => ({ code: "CL", reason, onDate: "2027-01-01" })) })]));
    for (const sentence of [
      "CL: Crediting starts on 1 Jan 2027",
      "CL: This category does not get this leave",
      "CL: Allowed, no monthly credit",
      "CL: Not enough service yet",
      "CL: At the maximum balance",
      "CL: Not credited yet (doctors only)",
      "CL: This leave type is inactive",
      "CL: Not eligible for this leave type",
      "CL: Not credited",
    ]) {
      expect(screen.getByText(sentence), sentence).toBeTruthy();
    }
    const text = document.body.textContent;
    expect(text).not.toMatch(/\bESI\b/);
    expect(text).not.toMatch(/gender|female|\bmale\b/i);
  });

  it("says 'before the crediting start date' when the page has no policy date", async () => {
    const user = setup({ accrualStartDate: "" });
    await previewWith(user, resultOf([person(1, { skipped: [{ code: "CL", reason: "BEFORE_ACCRUAL_START", onDate: "2027-01-01" }] })]));
    expect(screen.getByText("CL: Before the crediting start date")).toBeTruthy();
  });

  it("lists the employees that could not be previewed with their Emp No", async () => {
    const user = setup();
    await previewWith(user, { ...STORY(), failed: [{ empNo: 1005, message: "Employee not found." }] });
    expect(screen.getByText("Emp No 1005: Employee not found.")).toBeTruthy();
  });

  it("can show only the employees with credits", async () => {
    const user = setup();
    await previewWith(user, STORY());
    expect(screen.getByText("Joseph Mathew")).toBeTruthy();
    await user.click(screen.getByRole("switch", { name: "Show only employees with credits" }));
    expect(screen.queryByText("Joseph Mathew")).toBeNull();
    expect(screen.getByText("Anu Thomas")).toBeTruthy();
  });

  it("pages the table 25 employees at a time", async () => {
    const user = setup();
    const many = Array.from({ length: 30 }, (_, i) => person(i + 1, { rows: [credit("2027-03-01")] }));
    await previewWith(user, resultOf(many, { days: "30.0" }));
    expect(screen.getByText("1001")).toBeTruthy();
    expect(screen.getByText("1025")).toBeTruthy();
    expect(screen.queryByText("1026")).toBeNull();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    expect(screen.getByText(/Showing 1–25 of 30 employees/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(screen.getByText("1026")).toBeTruthy();
    expect(screen.getByText("1030")).toBeTruthy();
    expect(screen.queryByText("1001")).toBeNull();
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    expect(screen.getByText(/Showing 26–30 of 30 employees/)).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: /Next/ }))).toBe(true);
  });

  it("shows the service's refusal of a scope with more than 500 employees as an alert, and keeps Post closed", async () => {
    const user = setup();
    const message = "More than 500 employees match — narrow the scope (organization, department, category or one employee)";
    previewLeaveCreditsAction.mockResolvedValue({ __actionError: message });
    await user.click(previewButton());
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Preview" })).toBeNull();
    expect(isDisabled(postButton())).toBe(true);
  });
});

describe("ProcessCreditsPanel: one employee by Emp No", () => {
  it("looks the Emp No up, previews that employment only, and names the employee in the confirmation", async () => {
    const user = setup();
    findCreditEmployeeAction.mockResolvedValue({ employmentId: 101, empNo: 1001, fullName: "Anu Thomas" });
    await user.type(screen.getByLabelText("One employee (Emp No)"), "1001");
    await previewWith(user, resultOf([person(1, { fullName: "Anu Thomas", rows: [credit("2027-03-01")] })], { days: "1.0" }));
    expect(findCreditEmployeeAction).toHaveBeenCalledWith("1001");
    expect(previewLeaveCreditsAction).toHaveBeenCalledWith({ employmentId: 101, asOf: TODAY });
    await user.click(postButton());
    expect(screen.getByRole("alertdialog").textContent).toContain("Scope: Emp No 1001 (Anu Thomas).");
  });

  it("shows the lookup's message when the Emp No is unknown", async () => {
    const user = setup();
    findCreditEmployeeAction.mockResolvedValue({ __actionError: "No employee with this Emp No in the part of the campus you can process." });
    await user.type(screen.getByLabelText("One employee (Emp No)"), "999");
    await user.click(previewButton());
    expect(await screen.findByText("No employee with this Emp No in the part of the campus you can process.")).toBeTruthy();
    expect(previewLeaveCreditsAction).not.toHaveBeenCalled();
  });
});

describe("ProcessCreditsPanel: posting", () => {
  it("asks for confirmation that states the scope, the date and what will be credited, and posts nothing until confirmed", async () => {
    const user = setup();
    await previewWith(user, STORY());
    await user.click(postButton());
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Scope: all employees you can process.");
    expect(dialog.textContent).toContain("As of 15 Mar 2027.");
    expect(dialog.textContent).toContain("2 employees, 3 entries, 3.0 days will be credited.");
    expect(postLeaveCreditsAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(postLeaveCreditsAction).not.toHaveBeenCalled();
  });

  it("posts exactly the previewed input and shows what was written", async () => {
    const user = setup();
    await previewWith(user, STORY());
    postLeaveCreditsAction.mockResolvedValue(POSTED);
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText("Leave credits posted")).toBeTruthy();
    expect(postLeaveCreditsAction).toHaveBeenCalledWith({ asOf: TODAY, organizationId: undefined, departmentId: undefined, employmentCategoryId: undefined });
    expect(screen.getByText(/3 employees processed, 3 entries written, 3\.0 days credited\./)).toBeTruthy();
    // The numbers on screen are out of date after a post: the table is gone and Post is closed until the next preview.
    expect(screen.queryByRole("region", { name: "Preview" })).toBeNull();
    expect(isDisabled(postButton())).toBe(true);
  });

  it("lists each employee that failed with its Emp No", async () => {
    const user = setup();
    await previewWith(user, STORY());
    postLeaveCreditsAction.mockResolvedValue({ ...POSTED, employees: 2, rows: 2, days: "2.0", failed: [{ empNo: 1002, message: "The leave credits of this employee could not be posted. Try again for this employee alone." }] });
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText("1 employee could not be posted")).toBeTruthy();
    expect(screen.getByText("Emp No 1002: The leave credits of this employee could not be posted. Try again for this employee alone.")).toBeTruthy();
  });

  it("says 'Nothing new to credit' (not 'already credited') when a repeat run writes nothing", async () => {
    const user = setup();
    await previewWith(user, STORY());
    postLeaveCreditsAction.mockResolvedValue({ asOf: TODAY, employees: 3, rows: 0, days: "0.0", alreadyCredited: 0, failed: [] });
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText("Nothing new to credit")).toBeTruthy();
    expect(screen.queryByText(/already credited/i)).toBeNull();
    expect(screen.queryByText("Leave credits posted")).toBeNull();
  });

  it("mentions entries that were already credited when another user posted first", async () => {
    const user = setup();
    await previewWith(user, STORY());
    postLeaveCreditsAction.mockResolvedValue({ ...POSTED, rows: 1, days: "1.0", alreadyCredited: 2 });
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText("2 entries were already credited and left as they are.")).toBeTruthy();
  });

  it("shows a busy overlay while posting and keeps Preview and Post closed", async () => {
    const user = setup();
    await previewWith(user, STORY());
    let finish;
    postLeaveCreditsAction.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText(/Posting leave credits\. Please wait/)).toBeTruthy();
    expect(isDisabled(previewButton())).toBe(true);
    expect(isDisabled(screen.getByRole("button", { name: "Posting..." }))).toBe(true);
    finish(POSTED);
    await waitFor(() => expect(screen.queryByText(/Please wait/)).toBeNull());
  });

  it("shows the server's message when the post is refused", async () => {
    const user = setup();
    await previewWith(user, STORY());
    postLeaveCreditsAction.mockResolvedValue({ __actionError: "You do not have permission to do this." });
    await user.click(postButton());
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Post credits" }));
    expect(await screen.findByText("You do not have permission to do this.")).toBeTruthy();
  });
});

describe("ProcessCreditsPanel: before the crediting start date", () => {
  const MESSAGE = "Crediting starts on 1 Jan 2027. Nothing is credited before it. You can still enter opening balances on each employee's leave page.";
  const early = () => ({ ...resultOf([person(1), person(2)]), asOf: "2026-11-25", beforeAccrualStart: true, accrualStartDate: "2027-01-01" });

  it("says when crediting starts after a preview that comes back before the accrual start, and keeps Post disabled", async () => {
    const user = setup({ today: "2026-11-25" });
    await previewWith(user, early());
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(screen.getByText("Before the crediting start date")).toBeTruthy();
    expect(isDisabled(postButton())).toBe(true);
    expect(screen.queryByText("Nothing to post for this scope and date.")).toBeNull();
  });

  it("keeps Post disabled even if such a preview were to carry rows", async () => {
    const user = setup({ today: "2026-11-25" });
    const withRows = { ...early(), totals: { employees: 2, rows: 1, days: "1.0", alreadyCredited: 0 } };
    await previewWith(user, withRows);
    expect(isDisabled(postButton())).toBe(true);
  });

  it("shows no such notice for an ordinary preview", async () => {
    const user = setup();
    await previewWith(user, STORY());
    expect(screen.queryByText(MESSAGE)).toBeNull();
  });
});
