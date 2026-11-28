// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SeniorityLevelsTable } from "@/features/seniority-level/components/seniority-levels-table";

const row = (id, name, rank, active = 1) => ({ id, campus_id: 1, name, level_rank: rank, is_active: active });

describe("SeniorityLevelsTable", () => {
  it("shows the name and the rank", () => {
    render(<SeniorityLevelsTable items={[row(1, "Staff", 10), row(4, "Assistant Manager", 40)]} canManage />);
    const manager = screen.getByText("Assistant Manager", { selector: "span.font-medium" }).closest("tr");
    expect(within(manager).getByText("40")).toBeTruthy();
  });

  it("links to the edit page, labelled View when the user cannot edit", () => {
    const { unmount } = render(<SeniorityLevelsTable items={[row(1, "Staff", 10)]} canManage />);
    expect(screen.getByRole("link", { name: "Edit Staff" }).getAttribute("href")).toBe("/settings/hrm/seniority/1/edit");
    unmount();
    render(<SeniorityLevelsTable items={[row(1, "Staff", 10)]} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Staff" })).toBeTruthy();
  });

  it("marks an inactive level", () => {
    render(<SeniorityLevelsTable items={[row(1, "Old", 5, 0)]} canManage />);
    expect(within(screen.getByText("Old").closest("tr")).getByText("Inactive")).toBeTruthy();
  });

  it("has All / Active / Inactive tabs with counts and filters by them", async () => {
    const user = userEvent.setup();
    render(<SeniorityLevelsTable items={[row(1, "Staff", 10), row(2, "Manager", 50), row(3, "Old level", 5, 0)]} canManage />);
    expect(screen.getByRole("tab", { name: /All\s*3/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Active\s*2/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Inactive\s*1/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("Old level")).toBeTruthy();
    expect(screen.queryByText("Staff")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /^Active/ }));
    expect(screen.queryByText("Old level")).toBeNull();
    expect(screen.getByText("Manager")).toBeTruthy();
  });

  it("says there are none yet", () => {
    render(<SeniorityLevelsTable items={[]} canManage />);
    expect(screen.getByText("No seniority levels yet — add one to get started.")).toBeTruthy();
  });
});
