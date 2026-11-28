// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/leave-balance/actions/leave-ledger-actions", () => ({ openingBalanceAction: vi.fn(), adjustAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { LeaveEmployeeView } = await import("@/features/leave-balance/components/leave-employee-view");
const { creditModeText, kindText, signedDays } = await import("@/features/leave-balance/constants/ledger-text");

const entry = (id, code, entryKind, days, effectiveOn, note = null) => ({ id, leaveTypeId: code === "CL" ? 7 : 8, code, entryKind, days, effectiveOn, cycleStart: "2027-01-01", note, createdAt: "2027-01-01" });

const data = {
  header: { employmentId: 11, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30, categoryId: 5 },
  allowed: [
    { leaveTypeId: 7, code: "CL", name: "Casual", creditMode: "MONTHLY", daysPerYear: "12.00", credited: "1.0", used: "0.0", balance: "-1.0" },
    { leaveTypeId: 8, code: "EL", name: "Earned", creditMode: "YEARLY", daysPerYear: "15", credited: "5.0", used: "0.0", balance: "5.0" },
  ],
  ledger: {
    total: 5,
    page: 1,
    pageSize: 50,
    items: [
      entry(1, "CL", "CREDIT", "1.0", "2027-01-20"),
      entry(2, "CL", "ADJUSTMENT", "-2.0", "2027-02-10", "Counted twice"),
      entry(3, "EL", "OPENING", "5.0", "2027-01-01", "From the old register"),
      entry(4, "EL", "CARRY_FORWARD", "-3.0", "2026-12-31"),
      entry(5, "EL", "CARRY_FORWARD", "3.0", "2027-01-01"),
    ],
  },
};

const view = (props = {}) => render(<LeaveEmployeeView data={data} today="2027-03-15" basePath="/hr/leave/balances/11" {...props} />);

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("LeaveEmployeeView", () => {
  it("names the employee by Emp No and never shows an Emp ID", () => {
    view();
    expect(screen.getByText("Anu Thomas")).toBeTruthy();
    expect(screen.getByText("1001")).toBeTruthy();
    expect(screen.queryByText(/emp id/i)).toBeNull();
  });

  it("the Allowed leaves table says in words how each type is credited, then credited, used and balance", () => {
    view();
    const table = within(screen.getByRole("region", { name: "Allowed leaves" }));
    expect(table.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Leave type", "How it is credited", "Credited", "Used", "Balance"]);
    const cl = table.getByText("Casual").closest("tr");
    expect(within(cl).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Casual CL", "12 days a year, credited month by month", "1.0", "0.0", "-1.0"]);
    const el = table.getByText("Earned").closest("tr");
    expect(within(el).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Earned EL", "15 days a year, credited at the start of the year", "5.0", "0.0", "5.0"]);
  });

  it("the ledger shows date, type, the kind in words, the days with their sign, and the note", () => {
    view();
    const ledger = within(screen.getByRole("region", { name: "Leave ledger" }));
    expect(ledger.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Date", "Leave type", "Entry", "Days", "Note"]);
    const rows = ledger.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["20 Jan 2027", "CL", "Credit", "+1.0", ""],
      ["10 Feb 2027", "CL", "Adjustment", "-2.0", "Counted twice"],
      ["1 Jan 2027", "EL", "Opening balance", "+5.0", "From the old register"],
      ["31 Dec 2026", "EL", "Carried forward - out of the old year", "-3.0", ""],
      ["1 Jan 2027", "EL", "Carried forward - into the new year", "+3.0", ""],
    ]);
    expect(screen.getByText("Showing 1–5 of 5 entries")).toBeTruthy();
  });

  it("says so when there is nothing yet", () => {
    view({ data: { ...data, allowed: [], ledger: { items: [], total: 0, page: 1, pageSize: 50 } } });
    expect(screen.getByText("No leave type is allowed for this employee's current category.")).toBeTruthy();
    expect(screen.getByText("No ledger entries yet.")).toBeTruthy();
  });

  it("has no Opening balance or Adjust button without the right to adjust (the default)", () => {
    view();
    expect(screen.queryByRole("button", { name: "Opening balance" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Adjust" })).toBeNull();
  });

  it("has no Opening balance or Adjust button when canAdjust is false", () => {
    view({ canAdjust: false });
    expect(screen.queryByRole("button", { name: "Opening balance" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Adjust" })).toBeNull();
  });

  it("offers Opening balance and Adjust to a holder of HR.LEAVE.ADJUST for the whole campus", () => {
    view({ canAdjust: true });
    expect(screen.getByRole("button", { name: "Opening balance" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Adjust" })).toBeTruthy();
  });
});

describe("ledger text", () => {
  it("writes each credit mode in plain words", () => {
    expect(creditModeText("MONTHLY", "12.00")).toBe("12 days a year, credited month by month");
    expect(creditModeText("MONTHLY", "7.50")).toBe("7.5 days a year, credited month by month");
    expect(creditModeText("ON_COMPLETION", "10")).toBe("10 days, credited after the service period");
    expect(creditModeText("YEARLY", "15")).toBe("15 days a year, credited at the start of the year");
    expect(creditModeText("PER_OCCASION", "180.0")).toBe("Up to 180 days for each occasion");
    expect(creditModeText("NONE", "0")).toBe("Allowed, no quota");
  });

  it("names the kinds and signs the days", () => {
    expect(kindText("LAPSE")).toBe("Lapse");
    expect(kindText("DEBIT")).toBe("Leave taken");
    expect(signedDays("2.5")).toBe("+2.5");
    expect(signedDays("-2.5")).toBe("-2.5");
  });
});
