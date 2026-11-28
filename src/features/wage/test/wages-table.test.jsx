// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));

const { WagesTable } = await import("@/features/wage/components/wages-table");

const row = (patch = {}) => ({
  id: 41, employee_no: 7007, emp_id: 1005, full_name: "Asha Nair", organization_name: "Dental College", department_name: "Human Resources", designation_name: "Manager", lineCount: 3, ...patch,
});

describe("WagesTable", () => {
  it("shows Emp No (never the Emp ID), name, organization, department and designation", () => {
    render(<WagesTable items={[row()]} showCounts />);
    const tr = screen.getByText("Asha Nair").closest("tr");
    expect(within(tr).getByText("7007")).toBeTruthy();
    expect(screen.queryByText("1005")).toBeNull();
    for (const text of ["Dental College", "Human Resources", "Manager"]) expect(within(tr).getByText(text)).toBeTruthy();
  });

  it("shows the Pay lines column only when the actor holds both keys, with a dash for a row outside that scope", () => {
    const { unmount } = render(<WagesTable items={[row(), row({ id: 42, employee_no: 7008, full_name: "Bala", lineCount: null })]} showCounts />);
    expect(screen.getByRole("columnheader", { name: "Pay lines" })).toBeTruthy();
    expect(within(screen.getByText("Asha Nair").closest("tr")).getByText("3")).toBeTruthy();
    expect(within(screen.getByText("Bala").closest("tr")).getByText("—", { selector: "span" })).toBeTruthy();
    unmount();
    render(<WagesTable items={[row()]} showCounts={false} />);
    expect(screen.queryByRole("columnheader", { name: "Pay lines" })).toBeNull();
    expect(screen.queryByText("3")).toBeNull();
  });

  it("links each row to its wage detail", () => {
    render(<WagesTable items={[row(), row({ id: 42, employee_no: 7008, full_name: "Bala" })]} showCounts />);
    expect(screen.getByRole("link", { name: "Open the wages of Bala" }).getAttribute("href")).toBe("/hr/wages/42");
  });

  it("never shows an amount, a total or a percentage", () => {
    const { container } = render(<WagesTable items={[row({ amount: "1500.10", grossAmount: "3500.30" })]} showCounts />);
    expect(container.textContent).not.toMatch(/1500|3500|%|₹/);
  });

  it("says so when nothing matches", () => {
    render(<WagesTable items={[]} showCounts={false} />);
    expect(screen.getByText("No employee matches the search or filters.")).toBeTruthy();
  });
});
