// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { EarnTypesTable } from "@/features/earn-type/components/earn-types-table";

const row = (id, name, kind, active = 1) => ({ id, campus_id: 1, name, kind, is_active: active });

describe("EarnTypesTable", () => {
  it("shows the kind as Earning or Deduction", () => {
    render(<EarnTypesTable items={[row(1, "Fixed wages", "EARNING"), row(2, "Deductions", "DEDUCTION")]} canManage />);
    expect(within(screen.getByText("Fixed wages").closest("tr")).getByText("Earning")).toBeTruthy();
    expect(within(screen.getByText("Deductions").closest("tr")).getByText("Deduction")).toBeTruthy();
  });

  it("links to the edit page, labelled View when the user cannot edit", () => {
    const { unmount } = render(<EarnTypesTable items={[row(1, "Earnings", "EARNING")]} canManage />);
    expect(screen.getByRole("link", { name: "Edit Earnings" }).getAttribute("href")).toBe("/settings/hrm/earn-types/1/edit");
    unmount();
    render(<EarnTypesTable items={[row(1, "Earnings", "EARNING")]} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Earnings" })).toBeTruthy();
  });

  it("marks an inactive earn type", () => {
    render(<EarnTypesTable items={[row(1, "Old", "EARNING", 0)]} canManage />);
    expect(within(screen.getByText("Old").closest("tr")).getByText("Inactive")).toBeTruthy();
  });

  it("says there are none yet", () => {
    render(<EarnTypesTable items={[]} canManage />);
    expect(screen.getByText("No earn types yet — add one to get started.")).toBeTruthy();
  });
});
