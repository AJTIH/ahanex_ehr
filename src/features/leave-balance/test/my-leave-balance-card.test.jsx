// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

const { MyLeaveBalanceCard, LeaveBalanceTiles } = await import("@/features/leave-balance/components/my-leave-balance-card");

const cl = { leaveTypeId: 7, code: "CL", name: "Casual", balance: "3.5", credited: "6.0", used: "2.5", quota: true, note: null };
const ml = { leaveTypeId: 8, code: "ML", name: "Marriage", balance: null, credited: null, used: null, quota: false, note: "Up to 5 days for each occasion" };
const pl = { leaveTypeId: 9, code: "PL", name: "Paternity", balance: null, credited: null, used: null, quota: false, note: "Allowed, no monthly credit" };
const balances = (cards) => ({ employmentId: 41, empNo: 1001, cards });

describe("MyLeaveBalanceCard", () => {
  it("renders nothing without balances (a login with no person or no live employment)", () => {
    const { container } = render(<MyLeaveBalanceCard balances={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("has the title and one tile per leave type", () => {
    render(<MyLeaveBalanceCard balances={balances([cl, ml])} />);
    expect(screen.getByText("My leave balance")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows a quota type with its balance, days, credited and used", () => {
    render(<MyLeaveBalanceCard balances={balances([cl])} />);
    const tile = screen.getByTestId("leave-card-CL");
    expect(within(tile).getByText("Casual")).toBeTruthy();
    expect(within(tile).getByText("3.5")).toBeTruthy();
    expect(within(tile).getByText("days")).toBeTruthy();
    expect(within(tile).getByText("credited 6.0 · used 2.5")).toBeTruthy();
    expect(within(tile).queryByText("Allowed")).toBeNull();
  });

  it("shows a type without a quota as an Allowed badge with its note and no number", () => {
    render(<MyLeaveBalanceCard balances={balances([ml, pl])} />);
    const marriage = screen.getByTestId("leave-card-ML");
    expect(within(marriage).getByText("Allowed")).toBeTruthy();
    expect(within(marriage).getByText("Up to 5 days for each occasion")).toBeTruthy();
    expect(within(marriage).queryByText("days")).toBeNull();
    expect(within(marriage).queryByText(/credited/)).toBeNull();
    expect(within(screen.getByTestId("leave-card-PL")).getByText("Allowed, no monthly credit")).toBeTruthy();
  });

  it("marks a negative balance", () => {
    render(<MyLeaveBalanceCard balances={balances([{ ...cl, balance: "-1.0" }])} />);
    expect(screen.getByText("-1.0").className).toContain("text-destructive");
  });

  it("says no leave is set up for a category with no rules", () => {
    render(<MyLeaveBalanceCard balances={balances([])} />);
    expect(screen.getByText("No leave is set up for your category yet.")).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });
});

describe("LeaveBalanceTiles", () => {
  it("accepts its own empty message", () => {
    render(<LeaveBalanceTiles cards={[]} emptyMessage="Nothing here." />);
    expect(screen.getByText("Nothing here.")).toBeTruthy();
  });
});
