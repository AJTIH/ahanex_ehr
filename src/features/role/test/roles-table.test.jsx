// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RolesTable } from "@/features/role/components/roles-table";

const ROLES = [
  { id: 1, code: "SUPER_ADMIN", name: "Super Administrator", description: null, is_system: 1, is_active: 1, permission_count: 14, user_count: 1 },
  { id: 5, code: "OLD_ROLE", name: "Old role", description: "Retired", is_system: 0, is_active: 0, permission_count: 2, user_count: 0 },
];

const rowOf = (name) => within(screen.getByRole("cell", { name }).closest("tr"));

describe("RolesTable", () => {
  it("shows Active / Inactive from is_active, plus the System badge", () => {
    render(<RolesTable items={ROLES} canManage />);
    expect(rowOf("Super Administrator").getByText("Active")).toBeTruthy();
    expect(rowOf("Super Administrator").getByText("System")).toBeTruthy();
    expect(rowOf("Old role").getByText("Inactive")).toBeTruthy();
    expect(rowOf("Old role").queryByText("Active")).toBeNull();
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<RolesTable items={ROLES} canManage />);
    expect(screen.getByRole("link", { name: "Edit Old role" }).getAttribute("href")).toBe("/roles/5/edit");
    unmount();
    render(<RolesTable items={ROLES} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Old role" })).toBeTruthy();
  });

  it("shows the empty message", () => {
    render(<RolesTable items={[]} canManage />);
    expect(screen.getByText("No roles yet.")).toBeTruthy();
  });

  it("shows All / Active / Inactive tabs with counts", () => {
    render(<RolesTable items={ROLES} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Active\s*1/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Inactive\s*1/ })).toBeTruthy();
  });

  it("the Inactive tab lists only inactive roles", async () => {
    const user = userEvent.setup();
    render(<RolesTable items={ROLES} canManage />);
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByRole("cell", { name: "Super Administrator" })).toBeNull();
    expect(screen.getByRole("cell", { name: "Old role" })).toBeTruthy();
  });

  it("an empty tab says which roles are missing", async () => {
    const user = userEvent.setup();
    render(<RolesTable items={[ROLES[0]]} canManage />);
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("No inactive roles.")).toBeTruthy();
  });
});
