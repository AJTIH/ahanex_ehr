// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrganizationsTable } from "@/features/organization/components/organizations-table";

const ITEMS = [
  { id: 1, code: "TMH", name: "Travancore Medicity Hospital", is_active: 1 },
  { id: 2, code: "TAHS", name: "Allied Health School", is_active: 0 },
];
const rowOf = (name) => within(screen.getByText(name, { selector: "span.font-medium" }).closest("tr"));

describe("OrganizationsTable", () => {
  it("shows the code and Active / Inactive from is_active, with no Add control", () => {
    render(<OrganizationsTable items={ITEMS} canManage />);
    expect(rowOf("Travancore Medicity Hospital").getAllByText("TMH").length).toBeGreaterThan(0);
    expect(rowOf("Travancore Medicity Hospital").getByText("Active")).toBeTruthy();
    expect(rowOf("Allied Health School").getByText("Inactive")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Add/ })).toBeNull();
  });

  it("labels the row link Edit or View by permission", () => {
    const { unmount } = render(<OrganizationsTable items={ITEMS} canManage />);
    expect(screen.getByRole("link", { name: "Edit Allied Health School" }).getAttribute("href")).toBe("/organizations/2/edit");
    unmount();
    render(<OrganizationsTable items={ITEMS} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Allied Health School" })).toBeTruthy();
  });

  it("filters by the All / Active / Inactive tabs", async () => {
    const user = userEvent.setup();
    render(<OrganizationsTable items={ITEMS} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.queryByText("Travancore Medicity Hospital", { selector: "span.font-medium" })).toBeNull();
    expect(screen.getByText("Allied Health School", { selector: "span.font-medium" })).toBeTruthy();
  });
});
