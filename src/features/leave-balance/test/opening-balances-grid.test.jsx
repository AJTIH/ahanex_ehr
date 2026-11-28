// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }), usePathname: () => "/hr/leave/opening" }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn(), notifySaved: vi.fn() }));
vi.mock("@/features/leave-balance/actions/leave-opening-actions", () => ({
  saveOpeningBalancesAction: vi.fn(async () => ({ saved: 2, skipped: 0, failed: 0, failures: [] })),
  confirmOpeningImportAction: vi.fn(),
}));

const { OpeningBalancesGrid } = await import("@/features/leave-balance/components/opening-balances-grid");
const { saveOpeningBalancesAction } = await import("@/features/leave-balance/actions/leave-opening-actions");

const sheet = (patch = {}) => ({
  asOn: "2026-12-31",
  note: "Opening balance from old system",
  accrualStartDate: "2027-01-01",
  columns: [{ leaveTypeId: 1, code: "CL", name: "Casual" }, { leaveTypeId: 2, code: "AL", name: "Annual" }],
  rows: [
    { employmentId: 10, empNo: 4516, fullName: "Anil K", categoryName: "Permanent", departmentName: "Nursing", cells: { 1: { allowed: true, existing: "5.0" }, 2: { allowed: true, existing: null } } },
    { employmentId: 11, empNo: 4517, fullName: "Meera P", categoryName: "Permanent", departmentName: "ICU", cells: { 1: { allowed: true, existing: null }, 2: { allowed: false, existing: null } } },
  ],
  total: 2,
  page: 1,
  pageSize: 25,
  ...patch,
});
const renderGrid = (props = {}) => render(<OpeningBalancesGrid sheet={sheet()} chosen templateHref="/api/leave/opening/template?departmentId=1" params={{}} {...props} />);

beforeEach(() => vi.clearAllMocks());

describe("OpeningBalancesGrid", () => {
  it("keeps the boxes of a failed employee who is not on the page now (typed on another page)", async () => {
    const pageOne = sheet({ rows: [sheet().rows[0]], total: 2, pageSize: 1 });
    const pageTwo = sheet({ rows: [sheet().rows[1]], total: 2, page: 2, pageSize: 1 });
    const user = userEvent.setup();
    const { rerender } = renderGrid({ sheet: pageOne });
    await user.type(screen.getByLabelText("Anil K, AL days"), "9"); // typed on page 1 (employment 10)
    rerender(<OpeningBalancesGrid sheet={pageTwo} chosen templateHref={null} params={{}} />);
    await user.type(screen.getByLabelText("Meera P, CL days"), "3"); // typed on page 2 (employment 11)
    expect(screen.getByText("2 unsaved")).toBeTruthy();
    saveOpeningBalancesAction.mockResolvedValueOnce({ saved: 1, skipped: 0, failed: 1, failures: [{ empNo: 4516, employmentId: 10, message: "Enter days with at most one decimal." }] });
    await user.click(screen.getByRole("button", { name: /Save/ }));
    expect(await screen.findByText("Emp No 4516: Enter days with at most one decimal.")).toBeTruthy();
    expect(screen.getByText("1 unsaved")).toBeTruthy(); // Anil's box (page 1) is kept, Meera's (saved) is cleared
    rerender(<OpeningBalancesGrid sheet={pageOne} chosen templateHref={null} params={{}} />);
    expect(screen.getByLabelText("Anil K, AL days").value).toBe("9");
  });

  it("asks for a department before it lists anyone", () => {
    renderGrid({ chosen: false, sheet: sheet({ rows: [], columns: [], total: 0 }) });
    expect(screen.getByText(/Choose a department/)).toBeTruthy();
  });

  it("locks a recorded balance, shows '-' for a type the category does not allow, and gives the rest a days box", () => {
    renderGrid();
    expect(screen.getByText("5.0")).toBeTruthy();
    expect(screen.queryByLabelText("Anil K, CL days")).toBeNull();
    expect(screen.getByLabelText("Anil K, AL days")).toBeTruthy();
    expect(screen.getByLabelText("Meera P, CL days")).toBeTruthy();
    expect(screen.queryByLabelText("Meera P, AL days")).toBeNull();
  });

  it("counts what is typed and saves exactly those boxes", async () => {
    const user = userEvent.setup();
    renderGrid();
    expect(screen.getByText("0 unsaved")).toBeTruthy();
    await user.type(screen.getByLabelText("Anil K, AL days"), "9");
    await user.type(screen.getByLabelText("Meera P, CL days"), "3");
    expect(screen.getByText("2 unsaved")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(saveOpeningBalancesAction).toHaveBeenCalledTimes(1));
    expect(saveOpeningBalancesAction).toHaveBeenCalledWith({
      asOn: "2026-12-31",
      note: "Opening balance from old system",
      rows: [{ employmentId: 10, entries: [{ leaveTypeId: 2, days: "9" }] }, { employmentId: 11, entries: [{ leaveTypeId: 1, days: "3" }] }],
    });
    expect(await screen.findByText(/2 saved, 0 already recorded, 0 not saved/)).toBeTruthy();
  });

  it("disables Save for a date on or after the accrual start and with nothing typed", async () => {
    const user = userEvent.setup();
    renderGrid();
    const save = screen.getByRole("button", { name: /Save/ });
    expect(save.disabled).toBe(true);
    await user.type(screen.getByLabelText("Meera P, CL days"), "3");
    expect(save.disabled).toBe(false);
    const date = screen.getByLabelText(/Date of the balance/);
    await user.clear(date);
    await user.type(date, "2027-01-01");
    expect(screen.getByText("The date must be before 2027-01-01.")).toBeTruthy();
    expect(save.disabled).toBe(true);
  });

  it("lists the failures of a save with their Emp No and keeps those employees' boxes", async () => {
    saveOpeningBalancesAction.mockResolvedValueOnce({ saved: 0, skipped: 0, failed: 1, failures: [{ empNo: 4517, employmentId: 11, message: "No leave year contains this date." }] });
    const user = userEvent.setup();
    renderGrid();
    await user.type(screen.getByLabelText("Meera P, CL days"), "3");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    expect(await screen.findByText("Emp No 4517: No leave year contains this date.")).toBeTruthy();
    expect(screen.getByLabelText("Meera P, CL days").value).toBe("3");
  });
});
