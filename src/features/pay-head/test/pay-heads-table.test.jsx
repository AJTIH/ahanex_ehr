// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PayHeadsTable } from "@/features/pay-head/components/pay-heads-table";

const row = (patch = {}) => ({
  id: 1, campus_id: 1, earn_type_id: 2, earn_type_name: "Fixed wages", kind: "EARNING", name: "Basic + DA", nature: "FIXED",
  is_code_wage: 1, in_pf_wages: 1, in_esi_wages: 1, in_pt_base: 0, in_lwf_base: 0, in_tds_taxable: 0, in_bonus_base: 0, in_gratuity_base: 0, is_active: 1, ...patch,
});

describe("PayHeadsTable", () => {
  it("shows the earn type, the nature and one badge per treatment that is set", () => {
    render(<PayHeadsTable items={[row()]} canManage />);
    const tr = screen.getByText("Basic + DA").closest("tr");
    // Shown twice by design: under the name on a phone (sm:hidden) and in the Earn type column.
    expect(within(tr).getAllByText("Fixed wages").length).toBe(2);
    expect(within(tr).getByText("Fixed")).toBeTruthy();
    for (const label of ["Wages", "PF", "ESI"]) expect(within(tr).getByText(label)).toBeTruthy();
    expect(within(tr).queryByText("PT")).toBeNull();
    expect(within(tr).queryByText("Gratuity")).toBeNull();
  });

  it("shows a dash when nothing is set and marks a head under a Deduction earn type", () => {
    render(<PayHeadsTable items={[row({ id: 2, name: "Hostel fee", earn_type_name: "Deductions", kind: "DEDUCTION", nature: "VARIABLE", is_code_wage: 0, in_pf_wages: 0, in_esi_wages: 0 })]} canManage />);
    const tr = screen.getByText("Hostel fee").closest("tr");
    expect(within(tr).getByText("Deduction")).toBeTruthy();
    expect(within(tr).getByText("Variable")).toBeTruthy();
    expect(within(tr).getByText("—")).toBeTruthy();
  });

  it("links to the edit page, labelled View when the user cannot edit", () => {
    const { unmount } = render(<PayHeadsTable items={[row()]} canManage />);
    expect(screen.getByRole("link", { name: "Edit Basic + DA" }).getAttribute("href")).toBe("/settings/hrm/pay-heads/1/edit");
    unmount();
    render(<PayHeadsTable items={[row()]} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Basic + DA" })).toBeTruthy();
  });

  it("marks an inactive head and says when there are none", () => {
    const { unmount } = render(<PayHeadsTable items={[row({ is_active: 0 })]} canManage />);
    expect(within(screen.getByText("Basic + DA").closest("tr")).getByText("Inactive")).toBeTruthy();
    unmount();
    render(<PayHeadsTable items={[]} canManage />);
    expect(screen.getByText("No pay heads yet — add one to get started.")).toBeTruthy();
  });
});
