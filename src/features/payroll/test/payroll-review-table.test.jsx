// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/features/payroll/actions/payroll-actions", () => ({
  startRunAction: vi.fn(),
  cancelRunAction: vi.fn(),
  excludeLineAction: vi.fn(),
  includeLineAction: vi.fn(),
  finaliseRunAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { PayrollReviewTable, FinaliseRunButton, RESTRICTED_TEXT, FINALISE_TOOLTIP } = await import("@/features/payroll/components/payroll-review-table");
const { finaliseRunAction } = await import("@/features/payroll/actions/payroll-actions");

// A row as payrollReviewService.listLines returns it. The internal Emp ID is never part of it; `employeeId: 41` is put in on purpose to prove the
// table never prints it.
const row = (patch = {}) => ({
  id: 77, employeeId: 41, employeeNo: "1001", fullName: "Asha Nair", daysInPeriod: 31, paidDays: "29", lopDays: "2",
  gross: "28000.00", deductions: "1500.00", net: "26500.00", status: "OK", note: "2 loss-of-pay day(s)", excludeReason: null, ...patch,
});
const result = (patch = {}) => ({ restricted: false, periodId: 9, status: "LOCKED", rows: [row()], total: 1, page: 1, pageSize: 50, summary: null, canExclude: false, ...patch });

describe("PayrollReviewTable", () => {
  it("shows the Emp No, the name, the days and the amounts as rupees, and never the Emp ID", () => {
    render(<PayrollReviewTable result={result()} />);
    const tr = screen.getByText("Asha Nair").closest("tr");
    expect(within(tr).getByText("1001")).toBeTruthy();
    expect(within(tr).getByText("29")).toBeTruthy();
    expect(within(tr).getByText("2")).toBeTruthy();
    expect(within(tr).getByText(/28,000\.00/)).toBeTruthy();
    expect(within(tr).getByText(/1,500\.00/)).toBeTruthy();
    expect(within(tr).getByText(/26,500\.00/)).toBeTruthy();
    expect(within(tr).getByText("OK")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Emp No" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: /Emp ID/i })).toBeNull();
    expect(screen.queryByText("41")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Emp ID/i);
  });

  it("shows an exception badge, the excluded reason, and Exclude / Include only when the server allows it", () => {
    const rows = [row(), row({ id: 78, employeeNo: "1002", fullName: "Bala", status: "EXCLUDED", excludeReason: "On hold by HR" }), row({ id: 79, employeeNo: "1003", fullName: "Chitra", status: "EXCEPTION", note: "No pay line in force" })];
    const { unmount } = render(<PayrollReviewTable result={result({ rows })} />);
    expect(screen.queryByRole("button", { name: /Exclude|Include/ })).toBeNull();
    unmount();
    render(<PayrollReviewTable result={result({ rows, canExclude: true })} />);
    expect(screen.getByRole("button", { name: "Exclude Emp No 1001" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Include Emp No 1002" })).toBeTruthy();
    expect(within(screen.getByText("Bala").closest("tr")).getByText("On hold by HR")).toBeTruthy();
    expect(within(screen.getByText("Chitra").closest("tr")).getByText("Exception")).toBeTruthy();
  });

  it("shows no amount at all when restricted", () => {
    render(<PayrollReviewTable result={{ restricted: true }} />);
    expect(screen.getByText(RESTRICTED_TEXT)).toBeTruthy();
    expect(RESTRICTED_TEXT).toBe("Amounts hidden - you need Payroll view access");
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.body.textContent).not.toMatch(/₹|\d,\d{3}\.\d{2}/);
  });

  it("says so when the run has no lines", () => {
    render(<PayrollReviewTable result={result({ rows: [], total: 0 })} />);
    expect(screen.getByText("No calculated lines.")).toBeTruthy();
  });
});

describe("FinaliseRunButton", () => {
  it("is disabled while Finalise is switched off and carries the reason", () => {
    render(
      <TooltipProvider>
        <FinaliseRunButton enabled={false} departmentId={7} month="2026-10" />
      </TooltipProvider>,
    );
    expect(screen.getByRole("button", { name: "Finalise" }).disabled).toBe(true);
    expect(FINALISE_TOOLTIP).toBe("Available after statutory deductions are built");
    expect(screen.getByLabelText(`Finalise: ${FINALISE_TOOLTIP}`)).toBeTruthy();
  });

  it("asks the server to finalise the department's month, never an organization's", async () => {
    finaliseRunAction.mockResolvedValue({});
    render(
      <TooltipProvider>
        <FinaliseRunButton enabled departmentId={7} month="2026-10" />
      </TooltipProvider>,
    );
    await userEvent.setup({ pointerEventsCheck: 0 }).click(screen.getByRole("button", { name: "Finalise" }));
    await waitFor(() => expect(finaliseRunAction).toHaveBeenCalledTimes(1));
    expect(finaliseRunAction).toHaveBeenCalledWith({ departmentId: 7, month: "2026-10" });
  });
});
