// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/employee/actions/employee-actions", () => ({
  issueNextTermAction: vi.fn(),
  scheduleNextTermAction: vi.fn(),
  cancelScheduledTermAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { RenewalsTable } = await import("@/features/employee/components/renewals-table");

const categories = [{ id: 3, name: "Contract", stage: "CONTRACT" }];
const row = (patch = {}) => ({
  id: 40,
  emp_id: 7,
  employee_no: 310,
  full_name: "Asha",
  stage: "CONTRACT",
  term_end: "2026-12-01",
  daysLeft: 10,
  nextOptions: { renew: "CONTRACT", convert: "PERMANENT" },
  scheduled: null,
  ...patch,
});
const items = [
  row({ id: 40, full_name: "Asha", emp_id: 7, daysLeft: 10 }),
  row({ id: 41, full_name: "Bala", emp_id: 8, employee_no: 311, daysLeft: -3, term_end: "2026-09-29" }),
  row({ id: 42, full_name: "Chitra", emp_id: 9, employee_no: 312, daysLeft: 45, term_end: "2026-11-15" }),
];
const renderTable = (props = {}) => render(<RenewalsTable items={items} categories={categories} canIssue autoRenewEnabled today="2026-11-01" {...props} />);
const names = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[1].textContent);

beforeEach(() => vi.clearAllMocks());

describe("RenewalsTable - sending for approval", () => {
  it("shows the Send for approval button (the probation style) when approval is required, and the old button when it is not", () => {
    renderTable({ approvalRequired: true });
    expect(screen.getAllByRole("button", { name: "Send for approval" }).length).toBe(3);
    expect(screen.queryByRole("button", { name: "Approve and issue next term" })).toBeNull();
  });

  it("shows a waiting request instead of the button for that employee only", () => {
    renderTable({ approvalRequired: true, requests: { 40: { requestId: 9, requestNo: 12 } } });
    const asha = screen.getAllByRole("row")[1];
    expect(within(asha).getByText("Waiting for approval · request 12")).toBeTruthy();
    expect(within(asha).queryByRole("button", { name: "Send for approval" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Send for approval" })).toHaveLength(2);
  });
});

describe("RenewalsTable", () => {
  it("shows the empty message when nothing is due", () => {
    renderTable({ items: [] });
    expect(screen.getByText("Nothing is due for renewal or conversion.")).toBeTruthy();
  });

  it("lists Emp No, name, stage label and end date for each term, in the server's order", () => {
    renderTable();
    expect(names()).toEqual(["Asha", "Bala", "Chitra"]);
    const first = within(screen.getAllByRole("row")[1]).getAllByRole("cell");
    expect(first[0].textContent).toBe("310");
    expect(first[3].textContent).toBe("2026-12-01");
  });

  it("labels days left, and a term already over as overdue", () => {
    renderTable();
    expect(screen.getByText("10 days")).toBeTruthy();
    expect(screen.getByText("45 days")).toBeTruthy();
    const overdue = screen.getByText("3 days overdue");
    expect(overdue.className).toContain("text-destructive");
  });

  it("sorts the page by days left when the header is clicked, and flips on a second click", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByRole("button", { name: /Days left/ }));
    // A number column sorts the largest first on the first click (TanStack default).
    expect(names()).toEqual(["Chitra", "Asha", "Bala"]);
    expect(screen.getByRole("columnheader", { name: /Days left/ }).getAttribute("aria-sort")).toBe("descending");
    await user.click(screen.getByRole("button", { name: /Days left/ }));
    expect(names()).toEqual(["Bala", "Asha", "Chitra"]);
    expect(screen.getByRole("columnheader", { name: /Days left/ }).getAttribute("aria-sort")).toBe("ascending");
  });

  it("does not offer sorting on the Decision column", () => {
    renderTable();
    expect(screen.queryByRole("button", { name: /Decision/ })).toBeNull();
  });

  it("offers Approve and issue next term to a user with the edit right", () => {
    renderTable();
    expect(screen.getAllByRole("button", { name: "Approve and issue next term" })).toHaveLength(3);
    expect(screen.queryByText("View only")).toBeNull();
  });

  it("shows View only and no action button without the edit right", () => {
    renderTable({ canIssue: false });
    expect(screen.queryByRole("button", { name: "Approve and issue next term" })).toBeNull();
    expect(screen.getAllByText("View only")).toHaveLength(3);
  });

  it("replaces the action by the Scheduled label for a term with a pending approval", () => {
    const scheduled = { id: 5, action: "RENEW", termStart: "2026-12-02", status: "PENDING", reason: null, approvedByName: "Hema" };
    renderTable({ items: [row({ scheduled })] });
    expect(screen.getByText(/Scheduled for 2026-12-02/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and issue next term" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("shows the failure reason and still lets the user approve again", () => {
    const scheduled = { id: 5, action: "RENEW", termStart: "2026-12-02", status: "FAILED", reason: "The employee was already closed.", approvedByName: "Hema" };
    renderTable({ items: [row({ scheduled })] });
    expect(screen.getByText("Failed: The employee was already closed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve and issue next term" })).toBeTruthy();
  });

  it("links each row to the employee's edit page", () => {
    renderTable();
    expect(screen.getByRole("link", { name: "Open Asha" }).getAttribute("href")).toBe("/hr/employees/40/edit");
    expect(screen.getByRole("link", { name: "Open Bala" }).getAttribute("href")).toBe("/hr/employees/41/edit");
  });
});
