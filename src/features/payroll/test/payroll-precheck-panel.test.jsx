// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/payroll/actions/payroll-actions", () => ({
  startRunAction: vi.fn(),
  cancelRunAction: vi.fn(),
  excludeLineAction: vi.fn(),
  includeLineAction: vi.fn(),
  finaliseRunAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { PayrollPrecheckPanel } = await import("@/features/payroll/components/payroll-precheck-panel");
const { startRunAction } = await import("@/features/payroll/actions/payroll-actions");

const blockers = [
  { code: "PENDING_LEAVE", label: "Leave applications still waiting for a decision", count: 4, href: "/hr/leave/applications" },
  { code: "ROSTER_UNPUBLISHED", label: "Employees whose duty roster for this month is not published", count: 12, href: "/hr/roster" },
];
const warnings = [{ code: "NO_WAGE_LINES", label: "Employees with no pay line in force this month", count: 3, href: "/hr/wages" }];
const props = (patch = {}) => ({ precheck: { blockers: [], warnings: [] }, canRun: true, runnable: true, departmentId: 7, departmentName: "Nursing", month: "2026-10", monthText: "October 2026", ...patch });

describe("PayrollPrecheckPanel", () => {
  it("lists every blocker with its count and a link to the screen that clears it, and disables Start", () => {
    render(<PayrollPrecheckPanel {...props({ precheck: { blockers, warnings: [] }, canRun: false })} />);
    const list = screen.getByRole("region", { name: "Blockers" });
    for (const blocker of blockers) {
      const link = within(list).getByRole("link", { name: blocker.label });
      expect(link.getAttribute("href")).toBe(blocker.href);
      expect(within(link.closest("li")).getByText(String(blocker.count))).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Start run" }).disabled).toBe(true);
  });

  it("keeps Start disabled while a blocker exists even if the server said the user may run", () => {
    render(<PayrollPrecheckPanel {...props({ precheck: { blockers: blockers.slice(0, 1), warnings: [] }, canRun: true })} />);
    expect(screen.getByRole("button", { name: "Start run" }).disabled).toBe(true);
  });

  it("shows warnings with their counts and links, and still lets the run start", () => {
    render(<PayrollPrecheckPanel {...props({ precheck: { blockers: [], warnings } })} />);
    const list = screen.getByRole("region", { name: "Warnings" });
    expect(within(list).getByRole("link", { name: warnings[0].label }).getAttribute("href")).toBe("/hr/wages");
    expect(within(list).getByText("3")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Blockers" })).toBeNull();
    expect(screen.getByRole("button", { name: "Start run" }).disabled).toBe(false);
  });

  it("disables Start for a user without the run right, and for a month that has not ended", () => {
    const { unmount } = render(<PayrollPrecheckPanel {...props({ canRun: false })} />);
    expect(screen.getByRole("button", { name: "Start run" }).disabled).toBe(true);
    expect(screen.getByText("Starting a run needs the Payroll run right.")).toBeTruthy();
    unmount();
    render(<PayrollPrecheckPanel {...props({ precheck: null, runnable: false, canRun: false })} />);
    expect(screen.getByText("Payroll can be run only after the month has ended.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start run" }).disabled).toBe(true);
  });

  it("Start run asks for the department and the month, never an organization, and names the department in the confirmation", async () => {
    startRunAction.mockResolvedValue({ periodId: 12, blockers: [], warnings: [] });
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<PayrollPrecheckPanel {...props()} />);
    await user.click(screen.getByRole("button", { name: "Start run" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/^Nursing: the month is locked for this department/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Start run" }));
    await waitFor(() => expect(startRunAction).toHaveBeenCalledTimes(1));
    expect(startRunAction).toHaveBeenCalledWith({ departmentId: 7, month: "2026-10" });
  });
});
