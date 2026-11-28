// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { AttendanceSheetTable } from "@/features/attendance/components/attendance-sheet-table";
import { buildSheetModel } from "@/features/attendance/rules/sheet-model";

const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const rows = days.map((date, i) => ({ date, statusCode: i === 0 ? "A" : "P", status: "X", leave: null, codeLabel: null }));
const model = (people) => buildSheetModel({ month: "2026-11", days, people }, { scopeText: "Whole campus" });

describe("AttendanceSheetTable", () => {
  it("shows 30 day numbers and the 10 total columns", () => {
    render(<AttendanceSheetTable model={model([{ empNo: "4516", fullName: "Deepak Mohan", departmentName: "Medicine", month: { rows } }])} />);
    const table = screen.getByTestId("attendance-sheet");
    for (const label of ["P", "HD", "OFF", "H", "HP", "LV", "A", "ESI", "Calc. Days", "Days"]) expect(within(table).getAllByText(label).length).toBeGreaterThan(0);
    expect(within(table).getByText("30", { selector: "th" })).toBeTruthy();
  });

  it("an absent day carries the destructive style and the person is shown by Emp No", () => {
    render(<AttendanceSheetTable model={model([{ empNo: "4516", fullName: "Deepak Mohan", departmentName: "Medicine", month: { rows } }])} />);
    expect(screen.getByText("4516")).toBeTruthy();
    const absent = screen.getAllByText("A", { selector: "td" })[0];
    expect(absent.className).toContain("text-destructive");
  });

  it("says so when there is nobody", () => {
    render(<AttendanceSheetTable model={model([])} />);
    expect(screen.getByText("No employees for this selection.")).toBeTruthy();
    expect(screen.queryByTestId("attendance-sheet")).toBeNull();
  });
});
