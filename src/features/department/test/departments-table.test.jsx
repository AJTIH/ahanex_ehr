// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DepartmentsTable } from "@/features/department/components/departments-table";

const ITEMS = [
  { id: 1, code: "HR", name: "Human Resources", organization_name: "Hospital", parent_name: null, head_name: "Asha", is_active: 1 },
  { id: 2, code: "OLD", name: "Old Unit", organization_name: "Dental College", parent_name: "Human Resources", head_name: null, is_active: 0 },
];
const rowOf = (name) => within(screen.getByText(name, { selector: "span.font-medium" }).closest("tr"));

describe("DepartmentsTable", () => {
  it("shows Active / Inactive from is_active", () => {
    render(<DepartmentsTable items={ITEMS} canManage />);
    expect(rowOf("Human Resources").getByText("Active")).toBeTruthy();
    expect(rowOf("Old Unit").getByText("Inactive")).toBeTruthy();
  });

  it("shows the parent and head, with a dash when not set", () => {
    render(<DepartmentsTable items={ITEMS} canManage />);
    expect(rowOf("Old Unit").getByText("Human Resources")).toBeTruthy();
    expect(rowOf("Human Resources").getByText("Asha")).toBeTruthy();
    expect(rowOf("Human Resources").getAllByText("—").length).toBeGreaterThan(0);
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<DepartmentsTable items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Old Unit" }).getAttribute("href")).toBe("/departments/2/edit");
    unmount();
    render(<DepartmentsTable items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Old Unit" })).toBeTruthy();
  });

  it("has All / Active / Inactive tabs with counts and filters by them", async () => {
    const user = userEvent.setup();
    render(<DepartmentsTable items={ITEMS} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByText("Human Resources", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Old Unit", { selector: "span.font-medium" })).toBeTruthy();
  });

  it("shows the empty message", () => {
    render(<DepartmentsTable items={[]} canManage />);
    expect(screen.getByText("No departments yet — add one to get started.")).toBeTruthy();
  });
});
