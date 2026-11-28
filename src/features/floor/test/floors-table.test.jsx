// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FloorsTable } from "@/features/floor/components/floors-table";

const ITEMS = [
  { id: 1, code: "FLR0001", name: "Alpha", parent_name: "Parent One", level_number: 1, is_active: 1 },
  { id: 2, code: "FLR0002", name: "Omega", parent_name: "Parent Two", level_number: -1, is_active: 0 },
];
const rowOf = (name) => within(screen.getByText(name, { selector: "span.font-medium" }).closest("tr"));

describe("FloorsTable", () => {
  it("shows the code, building and Active / Inactive from is_active", () => {
    render(<FloorsTable items={ITEMS} canManage />);
    expect(rowOf("Alpha").getAllByText("FLR0001").length).toBeGreaterThan(0);
    expect(rowOf("Alpha").getAllByText("Parent One").length).toBeGreaterThan(0);
    expect(rowOf("Alpha").getByText("Active")).toBeTruthy();
    expect(rowOf("Omega").getByText("Inactive")).toBeTruthy();
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<FloorsTable items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Omega" }).getAttribute("href")).toBe("/floors/2/edit");
    unmount();
    render(<FloorsTable items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Omega" })).toBeTruthy();
  });

  it("has All / Active / Inactive tabs with counts and filters by them", async () => {
    const user = userEvent.setup();
    render(<FloorsTable items={ITEMS} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByText("Alpha", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Omega", { selector: "span.font-medium" })).toBeTruthy();
  });
});
