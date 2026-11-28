// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { TeamAttendanceTable } from "@/features/attendance/components/team-attendance-table";

const SUMMARY = { present: 18, lateWithinGrace: 3, lateWithoutReason: 1, earlyGoing: 0, missedPunch: 2, absent: 0, workedOnOff: 0, graceUsed: 45, graceMonthLimit: 90, deductionDays: 0.5 };
const PEOPLE = [
  { employmentId: 500, empNo: "4516", fullName: "A Nurse", departmentName: "Ward A", summary: SUMMARY },
  { employmentId: 501, empNo: "4517", fullName: "B Clerk", departmentName: "Billing", summary: null },
];
const KEEP = { department: 2, children: "0", month: "2027-03", q: "nu", page: 2 };
const rowOf = (empNo) => screen.getByText(empNo).closest("tr");

describe("TeamAttendanceTable", () => {
  it("shows each person by Emp No and name with the department and the month's counts", () => {
    render(<TeamAttendanceTable people={PEOPLE} openParams={KEEP} />);
    const row = within(rowOf("4516"));
    expect(row.getByText("A Nurse")).toBeTruthy();
    expect(row.getByText("Ward A")).toBeTruthy();
    expect(row.getByText("18")).toBeTruthy();
    expect(row.getByText("3")).toBeTruthy();
    expect(row.getByText("2")).toBeTruthy();
    expect(row.getByText("45 of 90 min")).toBeTruthy();
    expect(row.getByText("0.5")).toBeTruthy();
  });

  it("colours only the counts that are a problem: a zero is plain", () => {
    render(<TeamAttendanceTable people={PEOPLE} openParams={KEEP} />);
    const row = rowOf("4516");
    const late = within(row).getAllByText("1").find((el) => el.className.includes("text-destructive"));
    expect(late).toBeTruthy();
    for (const zero of within(row).getAllByText("0")) expect(zero.className).toContain("text-muted-foreground");
  });

  it("a person who was not employed in the month says so, in place of the counts", () => {
    render(<TeamAttendanceTable people={PEOPLE} openParams={KEEP} />);
    expect(within(rowOf("4517")).getByText("Not employed in this month")).toBeTruthy();
  });

  it("the Open link goes to that person with the list's filters, so Back returns to the same list", () => {
    render(<TeamAttendanceTable people={PEOPLE} openParams={KEEP} />);
    const link = screen.getByRole("link", { name: "Open attendance of Emp No 4516" });
    const url = new URL(link.getAttribute("href"), "http://x");
    expect(url.pathname).toBe("/hr/team-attendance/500");
    expect(Object.fromEntries(url.searchParams)).toEqual({ department: "2", children: "0", month: "2027-03", q: "nu", page: "2" });
  });

  it("leaves empty filters out of the link", () => {
    render(<TeamAttendanceTable people={[PEOPLE[0]]} openParams={{ department: undefined, children: undefined, month: "2027-03", q: "", page: undefined }} />);
    expect(screen.getByRole("link", { name: /Open attendance/ }).getAttribute("href")).toBe("/hr/team-attendance/500?month=2027-03");
  });

  it("shows the Emp No, never the internal id (the link carries the employment id, the page text does not)", () => {
    render(<TeamAttendanceTable people={PEOPLE} openParams={KEEP} />);
    expect(screen.queryByText("500")).toBeNull();
    expect(screen.queryByText("501")).toBeNull();
  });

  it("says when there is nobody", () => {
    render(<TeamAttendanceTable people={[]} openParams={{}} />);
    expect(screen.getByText("No employees found for this selection.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("TeamAttendanceTable: leave and unauthorised absence", () => {
  const WITH_LEAVE = [
    { employmentId: 600, empNo: "5001", fullName: "C Nurse", departmentName: "Ward A", summary: { ...SUMMARY, absent: 3, unauthorised: 1, leaveTenths: 25, leaveDays: "2.5" } },
    { employmentId: 601, empNo: "5002", fullName: "D Nurse", departmentName: "Ward A", summary: { ...SUMMARY, absent: 0, unauthorised: 0, leaveTenths: 0, leaveDays: "0.0" } },
    { employmentId: 602, empNo: "5003", fullName: "E Clerk", departmentName: "Billing", summary: null },
  ];

  it("has a Leave column that shows the days of approved leave, and a muted dash for none", () => {
    render(<TeamAttendanceTable people={WITH_LEAVE} openParams={KEEP} />);
    expect(screen.getByRole("columnheader", { name: "Leave" })).toBeTruthy();
    expect(within(rowOf("5001")).getByText("2.5")).toBeTruthy();
    expect(within(rowOf("5002")).getByText("—").className).toContain("text-muted-foreground");
  });

  it("says 'of which N UA' under the absent figure only for a person who has unauthorised absences", () => {
    render(<TeamAttendanceTable people={WITH_LEAVE} openParams={KEEP} />);
    expect(within(rowOf("5001")).getByText("of which 1 UA")).toBeTruthy();
    expect(within(rowOf("5002")).queryByText(/of which/)).toBeNull();
  });

  it("says 'of which N UA' under Missed punch for the missed punches that were not put right in time", () => {
    const people = [{ employmentId: 610, empNo: "5010", fullName: "F Nurse", departmentName: "Ward A", summary: { ...SUMMARY, missedPunch: 2, missedUnauthorised: 2, absent: 0, unauthorised: 0, leaveTenths: 0 } }];
    render(<TeamAttendanceTable people={people} openParams={KEEP} />);
    expect(within(rowOf("5010")).getByText("of which 2 UA")).toBeTruthy();
  });

  it("the 'Not employed in this month' cell spans every counting column (9)", () => {
    render(<TeamAttendanceTable people={WITH_LEAVE} openParams={KEEP} />);
    expect(within(rowOf("5003")).getByText("Not employed in this month").getAttribute("colspan")).toBe("9");
  });
});
