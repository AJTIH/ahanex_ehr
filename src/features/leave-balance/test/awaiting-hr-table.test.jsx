// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { isDisabled } from "../../../../test-support/dom.js";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/leave-balance/actions/leave-ledger-actions", () => ({ carryForwardAction: vi.fn(), lapseAwaitingAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const { AwaitingHrTable } = await import("@/features/leave-balance/components/awaiting-hr-table");

const ready = { employmentId: 11, empNo: 1001, fullName: "Anu Thomas", leaveTypeId: 7, code: "CL", cycleStart: "2026-01-01", cycleEnd: "2026-12-31", remaining: "3.0", creditsPending: false };
const pending = { employmentId: 12, empNo: 1002, fullName: "Meera Nair", leaveTypeId: 8, code: "EL", cycleStart: "2026-04-01", cycleEnd: "2027-03-31", remaining: "10.5", creditsPending: true };

const NOTICE = "Showing the newest 500 employees with a category change — older ones are not listed";

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

const rowOf = (name) => screen.getByText(name).closest("tr");

describe("AwaitingHrTable", () => {
  it("says there is nothing waiting when the list is empty, with no table", () => {
    render(<AwaitingHrTable items={[]} page={1} pageSize={25} total={0} />);
    expect(screen.getByText("Nothing waiting for HR")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("shows Emp No, name, leave type, the old year, and the days waiting - never an Emp ID", () => {
    render(<AwaitingHrTable items={[ready]} page={1} pageSize={25} total={1} />);
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Emp No", "Name", "Leave type", "Old year", "Days waiting", "Decide"]);
    const cells = within(rowOf("Anu Thomas")).getAllByRole("cell");
    expect(cells.slice(0, 5).map((cell) => cell.textContent)).toEqual(["1001", "Anu Thomas", "CL", "1 Jan 2026 – 31 Dec 2026", "3.0"]);
    expect(screen.queryByText(/emp id/i)).toBeNull();
  });

  it("offers Carry forward and Lapse on a row that can be decided", () => {
    render(<AwaitingHrTable items={[ready]} page={1} pageSize={25} total={1} />);
    const row = within(rowOf("Anu Thomas"));
    expect(isDisabled(row.getByRole("button", { name: "Carry forward" }))).toBe(false);
    expect(isDisabled(row.getByRole("button", { name: "Lapse" }))).toBe(false);
    expect(row.queryByText("Run Process credits first")).toBeNull();
  });

  it("when credits are still pending: says to run Process credits first and turns both buttons off", () => {
    render(<AwaitingHrTable items={[ready, pending]} page={1} pageSize={25} total={2} />);
    const blocked = within(rowOf("Meera Nair"));
    expect(blocked.getByText("Run Process credits first").getAttribute("href")).toBe("/hr/leave/process");
    expect(isDisabled(blocked.getByRole("button", { name: "Carry forward" }))).toBe(true);
    expect(isDisabled(blocked.getByRole("button", { name: "Lapse" }))).toBe(true);
    expect(screen.getAllByText("Run Process credits first")).toHaveLength(1);
    // the other row is unaffected
    expect(isDisabled(within(rowOf("Anu Thomas")).getByRole("button", { name: "Carry forward" }))).toBe(false);
  });

  it("shows the notice when the service looked only at the newest 500 employees", () => {
    render(<AwaitingHrTable items={[ready]} truncated page={1} pageSize={25} total={1} />);
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it("shows the notice together with the empty message", () => {
    render(<AwaitingHrTable items={[]} truncated page={1} pageSize={25} total={0} />);
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.getByText("Nothing waiting for HR")).toBeTruthy();
  });

  it("does not show the notice when nothing was cut off", () => {
    render(<AwaitingHrTable items={[ready]} truncated={false} page={1} pageSize={25} total={1} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("pages the list", () => {
    render(<AwaitingHrTable items={[ready, pending]} page={2} pageSize={25} total={30} />);
    expect(screen.getByText("Showing 26–30 of 30 old balances")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/hr/leave/awaiting");
  });

  it("wraps the table in the element the window-height fit measures, and keeps the rows per page in the pager links", () => {
    const { container } = render(<AwaitingHrTable items={[ready, pending]} page={2} pageSize={12} total={30} params={{ size: 12 }} />);
    expect(container.querySelector("#awaiting-hr-table table")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Previous" }).getAttribute("href")).toBe("/hr/leave/awaiting?size=12");
  });
});
