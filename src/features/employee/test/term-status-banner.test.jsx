// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TermStatusBanner } from "@/features/employee/components/term-status-banner";
import { probationCountdown } from "@/features/employee/rules/termRules";

const TODAY = "2026-11-24";
const contract = { stage: "CONTRACT", categoryName: "Contract", termStart: "2026-08-24", termEnd: "2027-08-23" };
const probation = (patch = {}) => ({ status: "IN_PROGRESS", startedOn: "2026-08-24", endsOn: "2026-11-24", ...patch });

describe("probationCountdown", () => {
  it("is danger when over or within 7 days, warning within 30, success beyond", () => {
    expect(probationCountdown("2026-11-20", TODAY)).toMatchObject({ tone: "danger", text: "4 days overdue" });
    expect(probationCountdown("2026-11-24", TODAY)).toMatchObject({ tone: "danger", text: "Ends today" });
    expect(probationCountdown("2026-12-01", TODAY)).toMatchObject({ tone: "danger", days: 7 });
    expect(probationCountdown("2026-12-02", TODAY)).toMatchObject({ tone: "warning", days: 8 });
    expect(probationCountdown("2026-12-24", TODAY)).toMatchObject({ tone: "warning", days: 30 });
    expect(probationCountdown("2026-12-25", TODAY)).toMatchObject({ tone: "success", days: 31 });
    expect(probationCountdown(null, TODAY)).toBeNull();
  });
});

describe("TermStatusBanner", () => {
  it("says the employee is in a contract and in a probation period, with both due dates and the days left", () => {
    render(<TermStatusBanner term={contract} probation={probation()} today={TODAY} />);
    expect(screen.getByText("In probation period")).toBeTruthy();
    expect(screen.getByText(/confirmation due 2026-11-24/)).toBeTruthy();
    expect(screen.getByText("Ends today")).toBeTruthy();
    expect(screen.getByText(/In Contract/)).toBeTruthy();
    expect(screen.getByText(/contract due for renewal 2027-08-23/)).toBeTruthy();
    expect(screen.getByText("272 days to go")).toBeTruthy();
  });

  it("flags an overdue probation", () => {
    render(<TermStatusBanner term={contract} probation={probation({ status: "OVERDUE", endsOn: "2026-11-20" })} today={TODAY} />);
    expect(screen.getByText("Probation period over - not confirmed yet")).toBeTruthy();
    expect(screen.getByText("4 days overdue")).toBeTruthy();
  });

  it("shows only the contract once the probation is confirmed", () => {
    render(<TermStatusBanner term={contract} probation={probation({ status: "CONFIRMED", confirmedOn: "2026-11-20" })} today={TODAY} />);
    expect(screen.queryByText("In probation period")).toBeNull();
    expect(screen.getByText(/In Contract/)).toBeTruthy();
  });

  it("shows nothing for a permanent employee with no probation", () => {
    const { container } = render(<TermStatusBanner term={{ stage: "PERMANENT", categoryName: "Permanent", termStart: "2020-01-01", termEnd: null }} probation={null} today={TODAY} />);
    expect(container.firstChild).toBeNull();
  });

  it("is worded as a preview on the entry screen", () => {
    render(<TermStatusBanner term={contract} probation={probation()} today={TODAY} preview />);
    expect(screen.getByText("Will be on probation")).toBeTruthy();
    expect(screen.getByText(/Will be in Contract/)).toBeTruthy();
    expect(screen.queryByText("Ends today")).toBeNull();
  });
});
