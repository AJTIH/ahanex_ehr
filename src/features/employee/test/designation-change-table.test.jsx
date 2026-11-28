// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/employee/actions/employee-actions", () => ({ changeDesignationAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { DesignationChangeTable } = await import("@/features/employee/components/designation-change-table");

const designations = [{ id: 50, name: "Manager", organizationId: 3 }, { id: 51, name: "Senior Manager", organizationId: 3 }];
const row = (patch = {}) => ({
  id: 41, employee_no: 7007, full_name: "Asha Nair", organization_id: 3, organization_name: "Dental College", department_name: "Human Resources",
  designation_id: 50, designation_name: "Manager", effective_from: "2026-01-05", ...patch,
});

beforeEach(() => vi.clearAllMocks());

describe("DesignationChangeTable", () => {
  it("shows Emp No (never the Emp ID), name, placement and the day the designation began", () => {
    render(<DesignationChangeTable items={[row({ emp_id: 1005 })]} designations={designations} canEdit />);
    expect(screen.getByText("7007")).toBeTruthy();
    expect(screen.queryByText("1005")).toBeNull();
    expect(screen.getByText("Asha Nair")).toBeTruthy();
    expect(screen.getByText("Dental College")).toBeTruthy();
    expect(screen.getByText("Human Resources")).toBeTruthy();
    expect(screen.getByText("Manager")).toBeTruthy();
    expect(screen.getByText("2026-01-05")).toBeTruthy();
  });

  it("gives each row a Change designation button and a link to the employee", () => {
    render(<DesignationChangeTable items={[row(), row({ id: 42, employee_no: 7008, full_name: "Bala" })]} designations={designations} canEdit />);
    expect(screen.getAllByRole("button", { name: "Change designation" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Open Bala" }).getAttribute("href")).toBe("/hr/employees/42/edit");
  });

  it("shows View only, with no button, to someone without the Edit right", () => {
    render(<DesignationChangeTable items={[row()]} designations={[]} canEdit={false} />);
    expect(screen.queryByRole("button", { name: "Change designation" })).toBeNull();
    expect(screen.getByText("View only")).toBeTruthy();
  });

  it("says so when nothing matches", () => {
    render(<DesignationChangeTable items={[]} designations={designations} canEdit />);
    expect(screen.getByText("No employee matches the search or filters.")).toBeTruthy();
  });
});
