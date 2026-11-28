// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/leave-type/actions/leave-type-actions", () => ({ getLeaveEntitlementsAction: vi.fn(), saveLeaveEntitlementsAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { LeaveTypesTable } = await import("@/features/leave-type/components/leave-types-table");

const row = (id, code, name, patch = {}) => ({ id, campus_id: 1, code, name, is_paid: 1, half_day_allowed: 1, counts_for_weekly_off: 1, gender_restriction: "ANY", doctors_only: 0, is_active: 1, ...patch });
const seeded = [
  row(1, "CL", "Casual"),
  row(2, "LWP", "Leave without pay", { is_paid: 0 }),
  row(3, "ML", "Maternity", { half_day_allowed: 0, gender_restriction: "FEMALE" }),
  row(4, "CNFL", "Conference", { half_day_allowed: 0, doctors_only: 1 }),
];

beforeEach(() => {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("LeaveTypesTable", () => {
  it("shows code, name, paid and half-day for the seeded rows", () => {
    render(<LeaveTypesTable items={seeded} canManage />);
    const casual = screen.getByText("Casual", { selector: "span.font-medium" }).closest("tr");
    expect(within(casual).getByText("CL")).toBeTruthy();
    expect(within(casual).getAllByText("Yes")).toHaveLength(2);
    const lwp = screen.getByText("Leave without pay").closest("tr");
    expect(within(lwp).getByText("No")).toBeTruthy();
  });

  it("names who can take a restricted type", () => {
    render(<LeaveTypesTable items={seeded} canManage />);
    expect(within(screen.getByText("Maternity").closest("tr")).getByText("Women only")).toBeTruthy();
    expect(within(screen.getByText("Conference").closest("tr")).getByText("Doctors only")).toBeTruthy();
  });

  it("has an Entitlements button per row and an edit link, labelled View without the Edit right", () => {
    const { unmount } = render(<LeaveTypesTable items={seeded} canManage />);
    expect(screen.getAllByRole("button", { name: /^Entitlements of / })).toHaveLength(4);
    expect(screen.getByRole("link", { name: "Edit Casual" }).getAttribute("href")).toBe("/settings/hrm/leave-types/1/edit");
    unmount();
    render(<LeaveTypesTable items={seeded} canManage={false} />);
    expect(screen.getByRole("link", { name: "View Casual" })).toBeTruthy();
  });

  it("marks an inactive type and filters by the All / Active / Inactive tabs", async () => {
    const user = userEvent.setup();
    render(<LeaveTypesTable items={[...seeded, row(5, "OLD", "Old kind", { is_active: 0 })]} canManage />);
    expect(within(screen.getByText("Old kind").closest("tr")).getByText("Inactive")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /All\s*5/ })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Inactive/ }));
    expect(screen.getByText("Old kind")).toBeTruthy();
    expect(screen.queryByText("Casual")).toBeNull();
  });

  it("says there are none yet", () => {
    render(<LeaveTypesTable items={[]} canManage />);
    expect(screen.getByText("No leave types yet — add one to get started.")).toBeTruthy();
  });
});
