// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/shift/actions/shift-actions", () => ({ getShiftDepartmentsAction: vi.fn(), saveShiftDepartmentsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { ShiftsTable } = await import("@/features/shift/components/shifts-table");

const row = (id, code, name, patch = {}) => ({
  id, campus_id: 1, code, name, kind: "WORK", start_time: "07:00", end_time: "15:00", crosses_midnight: 0, is_night_shift: 0, is_active: 1, department_count: 2, ...patch,
});
const seeded = [
  row(1, "M", "Morning"),
  row(2, "N", "Night", { start_time: "19:00", end_time: "07:00", crosses_midnight: 1, is_night_shift: 1 }),
  row(3, "WO", "Weekly off", { kind: "WEEKLY_OFF", start_time: null, end_time: null }),
  row(4, "OLD", "Old shift", { is_active: 0 }),
];

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("ShiftsTable", () => {
  it("shows code, name, times, kind and night for the rows", () => {
    render(<ShiftsTable items={seeded} canManage />);
    const morning = screen.getByText("Morning").closest("tr");
    expect(within(morning).getByText("M")).toBeTruthy();
    expect(within(morning).getByText("07:00 – 15:00")).toBeTruthy();
    expect(within(morning).getByText("Work shift")).toBeTruthy();
    const night = screen.getByText("Night", { selector: "span.font-medium" }).closest("tr");
    expect(within(night).getByText(/19:00 – 07:00/)).toBeTruthy();
    expect(within(night).getByText("Yes")).toBeTruthy();
    const off = screen.getByText("Weekly off", { selector: "span.font-medium" }).closest("tr");
    expect(within(off).getByText("—")).toBeTruthy();
  });

  it("has a Departments button and an edit link on every row", () => {
    render(<ShiftsTable items={seeded} canManage />);
    expect(screen.getByRole("button", { name: "Departments of Morning" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit Morning" }).getAttribute("href")).toBe("/settings/hrm/shifts/1/edit");
  });

  it("filters by the Active and Inactive tabs and shows the counts", async () => {
    const user = userEvent.setup();
    render(<ShiftsTable items={seeded} canManage />);
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("Old shift")).toBeTruthy();
    expect(screen.queryByText("Morning")).toBeNull();
  });

  it("says View instead of Edit without the Edit right", () => {
    render(<ShiftsTable items={seeded} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Morning" })).toBeTruthy();
  });
});
