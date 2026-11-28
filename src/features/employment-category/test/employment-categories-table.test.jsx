// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { EmploymentCategoriesTable } from "@/features/employment-category/components/employment-categories-table";

const row = (id, name, stage, term, active = 1) => ({ id, campus_id: 1, name, stage, term_months: term, max_total_months: null, has_probation: 1, is_pf_esi_eligible: 1, is_active: active });

describe("EmploymentCategoriesTable", () => {
  it("shows the stage label, the term and Yes/No columns", () => {
    render(<EmploymentCategoriesTable items={[row(1, "Contract", "CONTRACT", 12), row(2, "Permanent", "PERMANENT", null)]} canManage />);
    const contract = screen.getByText("Contract", { selector: "span.font-medium" }).closest("tr");
    expect(within(contract).getByText("12 months")).toBeTruthy();
    const permanent = screen.getByText("Permanent", { selector: "span.font-medium" }).closest("tr");
    expect(within(permanent).getByText("No end")).toBeTruthy();
  });

  it("links to the edit page, labelled View when the user cannot edit", () => {
    const { unmount } = render(<EmploymentCategoriesTable items={[row(1, "Contract", "CONTRACT", 12)]} canManage />);
    expect(screen.getByRole("link", { name: "Edit Contract" }).getAttribute("href")).toBe("/settings/hrm/categories/1/edit");
    unmount();
    render(<EmploymentCategoriesTable items={[row(1, "Contract", "CONTRACT", 12)]} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Contract" })).toBeTruthy();
  });

  it("marks an inactive category", () => {
    render(<EmploymentCategoriesTable items={[row(1, "Old", "CONTRACT", 12, 0)]} canManage />);
    expect(within(screen.getByText("Old").closest("tr")).getByText("Inactive")).toBeTruthy();
  });

  it("says there are none yet", () => {
    render(<EmploymentCategoriesTable items={[]} canManage />);
    expect(screen.getByText("No employment categories yet — add one to get started.")).toBeTruthy();
  });
});
