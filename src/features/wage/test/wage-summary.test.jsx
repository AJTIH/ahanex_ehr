// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { WageSummary } from "@/features/wage/components/wage-summary";
import { formatRupees } from "@/features/wage/components/format-rupees";

describe("formatRupees", () => {
  it("writes the DECIMAL string as rupees with Indian digit grouping and two decimals", () => {
    expect(formatRupees("1234567.5")).toMatch(/12,34,567\.50$/);
    expect(formatRupees("0.00")).toMatch(/0\.00$/);
    expect(formatRupees("3500.30")).toMatch(/3,500\.30$/);
  });

  it("keeps the minus sign of a negative amount", () => {
    expect(formatRupees("-250.75")).toMatch(/^-.*250\.75$/);
  });
});

describe("WageSummary", () => {
  const props = { grossAmount: "3500.30", recoveriesAmount: "250.50", netAmount: "3249.80", wagesShare: { percent: 60, belowHalf: false } };

  it("shows Gross, total recoveries and Net salary, all per month", () => {
    render(<WageSummary {...props} />);
    expect(screen.getByText("Gross (per month)")).toBeTruthy();
    expect(screen.getByText("Total recoveries (per month)")).toBeTruthy();
    expect(screen.getByText("Net salary (per month)")).toBeTruthy();
    expect(screen.getByText(/3,500\.30/)).toBeTruthy();
    expect(screen.getByText(/250\.50/)).toBeTruthy();
    expect(screen.getByText(/3,249\.80/)).toBeTruthy();
  });

  it("says what the net counts, so it is not taken for a complete take-home pay", () => {
    render(<WageSummary {...props} />);
    expect(screen.getByText("Gross minus the recoveries entered below. PF, ESI, NPS and LWF count when entered as pay lines; Profession Tax and TDS are not calculated.")).toBeTruthy();
  });

  it("shows a negative net in the warning colour, a positive one in the normal colour", () => {
    const { unmount } = render(<WageSummary {...props} netAmount="-250.75" />);
    expect(screen.getByText(/250\.75/, { selector: "[data-slot=card-title]" }).className).toContain("text-chart-5");
    unmount();
    render(<WageSummary {...props} />);
    expect(screen.getByText(/3,249\.80/).className).toContain("text-chart-1");
  });

  it("warns when the wages are below half of the gross", () => {
    render(<WageSummary {...props} grossAmount="10000.00" netAmount="10000.00" wagesShare={{ percent: 40, belowHalf: true }} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("Wages are 40% of gross; the Code on Wages expects at least 50%.");
    expect(note.className).toContain("text-chart-3");
  });

  it("states a healthy share quietly, without the warning colour", () => {
    render(<WageSummary {...props} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("Wages are 60% of gross");
    expect(note.className).not.toContain("text-chart-3");
  });

  it("shows no indicator, and no divide-by-zero, when there is no gross; the net is 0.00 too", () => {
    render(<WageSummary grossAmount="0.00" recoveriesAmount="0.00" netAmount="0.00" wagesShare={null} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getAllByText(/0\.00/).length).toBeGreaterThanOrEqual(3);
  });
});
