// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TermHistory } from "@/features/employee/components/term-history";

const TERMS = [
  { id: 10, employee_no: 8000001, category_name: "Trainee", stage: "TRAINEE", term_start: "2025-01-01", term_end: "2025-06-30", status: "CLOSED", closed_reason: "CONVERTED" },
  { id: 11, employee_no: 8000002, category_name: "Contract 1y", stage: "CONTRACT", term_start: "2025-07-01", term_end: "2026-06-30", status: "CLOSED", closed_reason: "RENEWED" },
  { id: 12, employee_no: 8000003, category_name: "Contract 1y", stage: "CONTRACT", term_start: "2026-07-01", term_end: null, status: "ACTIVE", closed_reason: null },
  { id: 13, employee_no: 8000004, category_name: "Permanent", stage: "PERMANENT", term_start: "2026-08-01", term_end: "2026-09-01", status: "LEFT", closed_reason: null },
  { id: 14, employee_no: 8000005, category_name: "Permanent", stage: "PERMANENT", term_start: "2026-09-02", term_end: "2026-09-03", status: "CLOSED", closed_reason: "OTHER" },
];
const row = (no) => screen.getByText(String(no)).closest("tr");

describe("TermHistory", () => {
  it("lists one row per Emp No", () => {
    render(<TermHistory terms={TERMS} currentId={12} />);
    expect(screen.getAllByRole("row")).toHaveLength(TERMS.length + 1);
  });

  it("links every term to its own file except the one being viewed", () => {
    render(<TermHistory terms={TERMS} currentId={12} />);
    expect(screen.getByRole("link", { name: "8000001" }).getAttribute("href")).toBe("/hr/employees/10/edit");
    expect(screen.getByRole("link", { name: "8000002" }).getAttribute("href")).toBe("/hr/employees/11/edit");
    expect(screen.queryByRole("link", { name: "8000003" })).toBeNull();
    expect(screen.getByText("8000003")).toBeTruthy();
  });

  it("compares the current id as a number, so a string id from the URL still matches", () => {
    render(<TermHistory terms={TERMS} currentId="12" />);
    expect(screen.queryByRole("link", { name: "8000003" })).toBeNull();
  });

  it("labels each status: current, why it closed, or left", () => {
    render(<TermHistory terms={TERMS} currentId={12} />);
    expect(row(8000003).textContent).toContain("Current");
    expect(row(8000001).textContent).toContain("Converted to permanent");
    expect(row(8000002).textContent).toContain("Renewed");
    expect(row(8000004).textContent).toContain("Left");
    expect(row(8000005).textContent).toContain("Closed"); // an unknown closing reason falls back to "Closed"
  });

  it("shows the stage name and 'No end date' for an open term", () => {
    render(<TermHistory terms={TERMS} currentId={12} />);
    expect(row(8000003).textContent).toContain("Contract");
    expect(row(8000003).textContent).toContain("No end date");
    expect(row(8000001).textContent).toContain("2025-06-30");
  });
});
