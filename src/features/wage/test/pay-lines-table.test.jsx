// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("@/features/wage/actions/wage-actions", () => ({
  addPayLineAction: vi.fn(),
  changePayLineAction: vi.fn(),
  endPayLineAction: vi.fn(),
  voidPayLineAction: vi.fn(),
  copyPayLinesAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));

const { PayLinesTable } = await import("@/features/wage/components/pay-lines-table");
const { PayLineHistory } = await import("@/features/wage/components/pay-line-history");

const line = (patch = {}) => ({
  id: 1, employeeId: 41, payHeadId: 5, headName: "Basic + DA", kind: "EARNING", isCodeWage: true, amount: "1500.10", effectiveFrom: "2026-02-01", effectiveTo: null, voidedAt: null, canChange: true, canVoid: true, ...patch,
});

describe("PayLinesTable", () => {
  it("shows the head, the monthly amount and the days", () => {
    render(<PayLinesTable title="Earnings" lines={[line()]} canEdit={false} />);
    const tr = screen.getByText("Basic + DA").closest("tr");
    expect(within(tr).getByText(/1,500\.10/)).toBeTruthy();
    expect(within(tr).getByText("2026-02-01")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Amount (per month)" })).toBeTruthy();
  });

  it("gives Change, End and Void to an editor on a line that allows them", () => {
    render(<PayLinesTable title="Earnings" lines={[line()]} canEdit />);
    for (const name of ["Change Basic + DA", "End Basic + DA", "Void Basic + DA"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("gives only Void to the latest line of a head that has already ended, and nothing to a line that is neither", () => {
    render(<PayLinesTable title="Earnings" lines={[line({ id: 1, effectiveTo: "2026-02-28", canChange: false, canVoid: true }), line({ id: 2, headName: "HRA", canChange: false, canVoid: false })]} canEdit />);
    expect(screen.getByRole("button", { name: "Void Basic + DA" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change Basic + DA" })).toBeNull();
    expect(screen.queryByRole("button", { name: /HRA/ })).toBeNull();
  });

  it("shows no buttons and no Actions column when the user cannot edit or the term is read only", () => {
    render(<PayLinesTable title="Earnings" lines={[line()]} canEdit={false} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });

  it("says so when there is nothing in force", () => {
    render(<PayLinesTable title="Deductions" lines={[]} canEdit emptyText="No deductions in force." />);
    expect(screen.getByText("No deductions in force.")).toBeTruthy();
  });
});

describe("PayLineHistory", () => {
  it("marks ended and voided lines and shows both amounts", () => {
    render(<PayLineHistory lines={[line({ id: 2, voidedAt: "2026-03-02 10:00:00", amount: "9999.00" }), line({ id: 1, effectiveTo: "2026-02-28" })]} />);
    expect(within(screen.getByText(/9,999\.00/).closest("tr")).getByText("Voided")).toBeTruthy();
    expect(within(screen.getByText(/1,500\.10/).closest("tr")).getByText("Ended")).toBeTruthy();
  });

  it("says so when there is no history", () => {
    render(<PayLineHistory lines={[]} />);
    expect(screen.getByText("No earlier pay lines.")).toBeTruthy();
  });
});
