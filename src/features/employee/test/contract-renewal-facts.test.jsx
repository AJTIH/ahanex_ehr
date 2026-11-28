// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ContractRenewalFacts } from "@/features/employee/components/contract-renewal-facts";

const TODAY = "2026-11-24";
const base = { stage: "CONTRACT", termEnd: "2026-12-01" };

describe("ContractRenewalFacts (what the approver sees on a contract renewal request)", () => {
  it("renew: the category and start of the next term, and when this term ends with the days left in a color", () => {
    const { container } = render(<ContractRenewalFacts today={TODAY} payload={{ ...base, action: "RENEW", categoryId: 3, categoryName: "Contract", termStart: "2026-12-02" }} />);
    expect(screen.getByText("Proposed: Renew for another term")).toBeTruthy();
    expect(screen.getByText("Next term category")).toBeTruthy();
    expect(screen.getByText("Contract")).toBeTruthy();
    expect(screen.getByText("2026-12-02")).toBeTruthy();
    expect(screen.getByText("7 days to go").className).toContain("text-destructive"); // 30 days or fewer on a term: red
    expect(container.firstChild.className).toContain("border-l-success");
  });

  it("convert: says it becomes a permanent term", () => {
    render(<ContractRenewalFacts today={TODAY} payload={{ ...base, action: "CONVERT", categoryId: 4, categoryName: "Permanent", termStart: "2026-12-02" }} />);
    expect(screen.getByText("Proposed: Convert to permanent")).toBeTruthy();
    expect(screen.getByText("Permanent")).toBeTruthy();
  });

  it("close: no next term, the day the employment ends, in red", () => {
    const { container } = render(<ContractRenewalFacts today={TODAY} payload={{ ...base, action: "CLOSE", leftOn: "2026-12-01" }} />);
    expect(screen.getByText("Proposed: Close the contract")).toBeTruthy();
    expect(screen.getByText("Employment ends on")).toBeTruthy();
    expect(screen.queryByText("Next term category")).toBeNull();
    expect(screen.queryByText("Next term starts on")).toBeNull();
    expect(container.firstChild.className).toContain("border-l-destructive");
  });

  it("shows an overdue term, and nothing for a request that carries no proposal", () => {
    render(<ContractRenewalFacts today={TODAY} payload={{ ...base, termEnd: "2026-11-20", action: "CLOSE" }} />);
    expect(screen.getByText("4 days overdue")).toBeTruthy();
    const { container } = render(<ContractRenewalFacts today={TODAY} payload={null} />);
    expect(container.firstChild).toBeNull();
  });
});
