// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { LeaveBalancesTable } = await import("@/features/leave-balance/components/leave-balances-table");

// Anu has CL and EL; Meera has only CL (negative). Columns are the types of THIS page's data, in code order: CL, EL.
const items = [
  { employmentId: 11, empNo: 1001, fullName: "Anu Thomas", balances: [{ leaveTypeId: 8, code: "EL", balance: "12.0" }, { leaveTypeId: 7, code: "CL", balance: "3.5" }] },
  { employmentId: 12, empNo: 1002, fullName: "Meera Nair", balances: [{ leaveTypeId: 7, code: "CL", balance: "-1.0" }] },
];

const rowOf = (name) => screen.getByText(name).closest("tr");
const cellTexts = (row) => within(row).getAllByRole("cell").map((cell) => cell.textContent);

describe("LeaveBalancesTable", () => {
  it("shows Emp No and Name, one column per leave type on the page, and never an Emp ID", () => {
    render(<LeaveBalancesTable items={items} page={1} pageSize={25} total={2} />);
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Emp No", "Name", "CL", "EL", "Leave page"]);
    expect(screen.queryByText(/emp id/i)).toBeNull();
    expect(screen.getByText("1001")).toBeTruthy();
    expect(screen.getByText("1002")).toBeTruthy();
  });

  it("shows each balance as the service returned it, and a dash where the employee has none of that type", () => {
    render(<LeaveBalancesTable items={items} page={1} pageSize={25} total={2} />);
    // The leave type code is in the cell for screen readers ("CL 3.5"); the column header carries it for everyone else.
    expect(cellTexts(rowOf("Anu Thomas"))).toEqual(["1001", "Anu Thomas", "CL 3.5", "EL 12.0", "Open"]);
    expect(cellTexts(rowOf("Meera Nair"))).toEqual(["1002", "Meera Nair", "CL -1.0", "—", "Open"]);
  });

  it("links each employee to their leave page", () => {
    render(<LeaveBalancesTable items={items} page={1} pageSize={25} total={2} />);
    expect(screen.getByRole("link", { name: "Leave page of Emp No 1001" }).getAttribute("href")).toBe("/hr/leave/balances/11");
    expect(screen.getByRole("link", { name: "Leave page of Emp No 1002" }).getAttribute("href")).toBe("/hr/leave/balances/12");
  });

  it("pages: shows the range and keeps the filters in the Previous and Next links", () => {
    render(<LeaveBalancesTable items={items} page={2} pageSize={25} total={60} params={{ q: "anu", organizationId: 3, departmentId: "", categoryId: undefined }} />);
    expect(screen.getByText("Showing 26–50 of 60 employees")).toBeTruthy();
    expect(screen.getByText("Page 2 of 3")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/hr/leave/balances?q=anu&organizationId=3");
    expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("/hr/leave/balances?q=anu&organizationId=3&page=3");
  });

  it("on the first page Previous is off", () => {
    render(<LeaveBalancesTable items={items} page={1} pageSize={25} total={60} />);
    expect(isDisabled(screen.getByRole("button", { name: "Previous" }))).toBe(true);
    expect(screen.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("/hr/leave/balances?page=2");
  });

  it("an empty page says so (the message the page chose) and has no leave type column", () => {
    render(<LeaveBalancesTable items={[]} page={1} pageSize={25} total={0} emptyMessage="No employee matches the search or filters." />);
    expect(screen.getByText("No employee matches the search or filters.")).toBeTruthy();
    expect(screen.getByText("No employees")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Emp No", "Name", "Leave page"]);
  });

  it("wraps the table in the element the window-height fit measures, and keeps the rows per page in the pager links", () => {
    const { container } = render(<LeaveBalancesTable items={items} page={2} pageSize={14} total={60} params={{ size: 14, q: "anu" }} />);
    expect(container.querySelector("#leave-balances-table table")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/hr/leave/balances?size=14&q=anu");
  });
});
