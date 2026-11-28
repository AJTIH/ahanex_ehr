// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DesignationsTable } from "@/features/designation/components/designations-table";

const ITEMS = [
  { id: 1, code: "DSG0001", name: "Staff Nurse", organization_name: "Hospital", is_active: 1 },
  { id: 2, code: "DSG0002", name: "Old Title", organization_name: "Dental College", is_active: 0 },
];
const rowOf = (name) => within(screen.getByText(name, { selector: "span.font-medium" }).closest("tr"));

describe("DesignationsTable", () => {
  it("shows the code, organization and Active / Inactive from is_active", () => {
    render(<DesignationsTable items={ITEMS} canManage />);
    expect(rowOf("Staff Nurse").getByText("DSG0001")).toBeTruthy();
    expect(rowOf("Staff Nurse").getByText("Active")).toBeTruthy();
    expect(rowOf("Old Title").getByText("Inactive")).toBeTruthy();
  });

  it("shows the seniority level name, and a dash when the designation has none", () => {
    render(
      <DesignationsTable
        items={[
          { id: 1, code: "DSG0001", name: "Matron", organization_name: "Hospital", is_active: 1, seniority_level_id: 5, seniority_level_name: "Manager", seniority_level_rank: 50 },
          { id: 2, code: "DSG0002", name: "Staff Nurse", organization_name: "Hospital", is_active: 1, seniority_level_id: null, seniority_level_name: null, seniority_level_rank: null },
        ]}
        canManage
      />,
    );
    expect(rowOf("Matron").getByText("Manager")).toBeTruthy();
    expect(rowOf("Staff Nurse").getByText("—")).toBeTruthy();
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<DesignationsTable items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Old Title" }).getAttribute("href")).toBe("/designations/2/edit");
    unmount();
    render(<DesignationsTable items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Old Title" })).toBeTruthy();
  });

  it("has All / Active / Inactive tabs with counts and filters by them", async () => {
    const user = userEvent.setup();
    render(<DesignationsTable items={ITEMS} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByText("Staff Nurse", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Old Title", { selector: "span.font-medium" })).toBeTruthy();
  });
});
