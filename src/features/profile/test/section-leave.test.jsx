// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

const { SectionLeave } = await import("@/features/profile/components/section-leave");

const cl = { leaveTypeId: 7, code: "CL", name: "Casual", balance: "3.5", credited: "6.0", used: "2.5", quota: true, note: null };
const ml = { leaveTypeId: 8, code: "ML", name: "Marriage", balance: null, credited: null, used: null, quota: false, note: "Up to 5 days for each occasion" };
const data = (cards) => ({ employmentId: 41, empNo: 1001, cards });

describe("SectionLeave", () => {
  it("renders nothing for a viewer without access (no data)", () => {
    const { container } = render(<SectionLeave data={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("is the Leave card with the anchor the quick link jumps to", () => {
    const { container } = render(<SectionLeave data={data([cl])} />);
    expect(container.querySelector("section#leave")).toBeTruthy();
    expect(screen.getByText("Leave")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Leave" })).toBeTruthy();
  });

  it("shows a quota type with its balance, a used bar, credited and used", () => {
    render(<SectionLeave data={data([cl])} />);
    const casual = screen.getByTestId("leave-card-CL");
    expect(within(casual).getByText("Casual")).toBeTruthy();
    expect(within(casual).getByText("3.5")).toBeTruthy();
    expect(within(casual).getByText("days left")).toBeTruthy();
    expect(within(casual).getByText("6.0")).toBeTruthy();
    expect(within(casual).getByText("2.5")).toBeTruthy();
    expect(within(casual).getByRole("progressbar", { name: "Casual: 2.5 of 6.0 days used" })).toBeTruthy();
    expect(within(casual).queryByText("Allowed")).toBeNull();
  });

  it("marks a negative balance as days over", () => {
    render(<SectionLeave data={data([{ ...cl, balance: "-1.0", credited: "6.0", used: "7.0" }])} />);
    expect(within(screen.getByTestId("leave-card-CL")).getByText("days over")).toBeTruthy();
  });

  it("is a table with a header and one row per leave type, quota types first", () => {
    render(<SectionLeave data={data([ml, cl])} />);
    for (const name of ["Leave type", "Credited", "Used", "Balance"]) expect(screen.getByRole("columnheader", { name })).toBeTruthy();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText("Casual")).toBeTruthy();
    expect(within(rows[2]).getByText("Marriage")).toBeTruthy();
  });

  it("shows a type without a quota as an Allowed row, with its note and no number", () => {
    render(<SectionLeave data={data([cl, ml])} />);
    const marriage = screen.getByTestId("leave-card-ML");
    expect(within(marriage).getByText("Allowed")).toBeTruthy();
    expect(within(marriage).getByText("Up to 5 days for each occasion")).toBeTruthy();
    expect(within(marriage).queryByRole("progressbar")).toBeNull();
  });

  it("has the compact explanation", () => {
    render(<SectionLeave data={data([cl])} />);
    expect(screen.getByText(/credited minus what is used/)).toBeTruthy();
  });

  it("shows the empty state for a category with no rules", () => {
    render(<SectionLeave data={data([])} />);
    expect(screen.getByText("No leave is set up for this category yet.")).toBeTruthy();
  });
});
