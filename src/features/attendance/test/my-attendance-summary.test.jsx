// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MyAttendanceSummary } from "@/features/attendance/components/my-attendance-summary";

const summary = { present: 18, lateWithinGrace: 3, lateWithoutReason: 1, earlyGoing: 0, missedPunch: 2, absent: 1, workedOnOff: 0, graceUsed: 45, graceMonthLimit: 90, deductionDays: 0 };
const tile = (id) => screen.getByTestId(id);

describe("MyAttendanceSummary", () => {
  it("shows the counts of the month", () => {
    render(<MyAttendanceSummary summary={summary} />);
    expect(within(tile("tile-present")).getByText("18")).toBeTruthy();
    expect(within(tile("tile-late")).getByText("1")).toBeTruthy();
    expect(within(tile("tile-early")).getByText("0")).toBeTruthy();
    expect(within(tile("tile-missed")).getByText("2")).toBeTruthy();
    expect(within(tile("tile-absent")).getByText("1")).toBeTruthy();
  });

  it("says how much of the month's grace has been used: 45 of 90 min", () => {
    render(<MyAttendanceSummary summary={summary} />);
    expect(within(tile("tile-grace")).getByText("3")).toBeTruthy();
    expect(within(tile("tile-grace")).getByText("Grace used 45 of 90 min")).toBeTruthy();
  });

  it("shows the half-day deductions tile only when there are some", () => {
    const { rerender } = render(<MyAttendanceSummary summary={summary} />);
    expect(screen.queryByTestId("tile-deductions")).toBeNull();
    rerender(<MyAttendanceSummary summary={{ ...summary, deductionDays: 1.5 }} />);
    expect(within(tile("tile-deductions")).getByText("1.5")).toBeTruthy();
    expect(within(tile("tile-deductions")).getByText("1.5 days in all")).toBeTruthy();
    rerender(<MyAttendanceSummary summary={{ ...summary, deductionDays: 1 }} />);
    expect(within(tile("tile-deductions")).getByText("1 day in all")).toBeTruthy();
  });

  it("does not colour a zero as a problem", () => {
    render(<MyAttendanceSummary summary={{ ...summary, missedPunch: 0, absent: 0, lateWithoutReason: 0 }} />);
    expect(within(tile("tile-missed")).getByText("0").className).not.toContain("text-destructive");
    expect(within(tile("tile-late")).getByText("0").className).not.toContain("text-chart-3");
  });
});

describe("MyAttendanceSummary: leave and unauthorised absence", () => {
  it("shows the days of approved leave, 0.0 when the summary has none", () => {
    const { unmount } = render(<MyAttendanceSummary summary={{ ...summary, leaveDays: "2.5", leaveTenths: 25 }} />);
    expect(within(tile("tile-leave")).getByText("2.5")).toBeTruthy();
    expect(within(tile("tile-leave")).getByText("days of approved leave")).toBeTruthy();
    unmount();
    render(<MyAttendanceSummary summary={summary} />);
    expect(within(tile("tile-leave")).getByText("0.0")).toBeTruthy();
  });

  it("shows the Unauthorised tile only when there is an unauthorised absence, in red", () => {
    const { unmount } = render(<MyAttendanceSummary summary={summary} />);
    expect(screen.queryByTestId("tile-unauthorised")).toBeNull();
    unmount();
    const { unmount: unmount2 } = render(<MyAttendanceSummary summary={{ ...summary, unauthorised: 2 }} />);
    expect(within(tile("tile-unauthorised")).getByText("2").className).toContain("text-destructive");
    expect(within(tile("tile-unauthorised")).getByText(/not put right in time/)).toBeTruthy();
    unmount2();
    render(<MyAttendanceSummary summary={{ ...summary, unauthorised: 1, missedUnauthorised: 2 }} />);
    expect(within(tile("tile-unauthorised")).getByText("3")).toBeTruthy(); // absent days and missed punches together
  });
});
