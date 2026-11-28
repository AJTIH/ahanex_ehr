// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApprovalsCentre, ApprovalsNav, RequestsList } from "@/features/approval/components/approvals-centre";

const figures = { waiting: 2, overdue: 1, returned: 0, others: 3, decided: 7 };
const item = {
  assignmentId: 4, requestId: 90, requestNo: 7, kindLabel: "Probation confirmation", subjectSummary: "Emp No 1204 - Asha K", status: "PENDING", stageName: "HR approval",
  stageType: "APPROVAL", dueAt: "2020-01-01T00:00:00Z", requestedAt: "2026-11-20T10:00:00Z", decidedAt: null, requestedByName: "Ajith",
};
const centre = (over = {}) => ({ tab: "waiting", figures, page: 1, pageSize: 25, total: 2, items: [item], ...over });

describe("ApprovalsCentre", () => {
  it("shows the four tiles and a chip with the count for every list", () => {
    render(<ApprovalsCentre basePath="/hr/approvals" centre={centre()} />);
    expect(screen.getAllByText("Waiting for me").length).toBeGreaterThan(1); // tile + chip
    expect(screen.getByRole("link", { name: /Overdue\s*1/ }).getAttribute("href")).toBe("/hr/approvals?tab=overdue");
    expect(screen.getByRole("link", { name: /Decided by me\s*7/ }).getAttribute("href")).toBe("/hr/approvals?tab=decided");
  });

  it("links a request to the same module's detail page and flags an overdue step", () => {
    render(<ApprovalsCentre basePath="/doc/approvals" centre={centre()} />);
    expect(screen.getByRole("link", { name: /Probation confirmation · 7/ }).getAttribute("href")).toBe("/doc/approvals/90");
    expect(screen.getByText("Overdue", { selector: "[data-slot=badge]" })).toBeTruthy();
  });

  it("shows the empty state of the chosen tab", () => {
    render(<ApprovalsCentre basePath="/approvals" centre={centre({ tab: "returned", items: [], total: 0 })} />);
    expect(screen.getByText("Nothing was returned to you")).toBeTruthy();
  });
});

describe("RequestsList", () => {
  it("shows the status of a request the user sent", () => {
    render(<RequestsList items={[{ ...item, assignmentId: null, status: "RETURNED", dueAt: null }]} basePath="/approvals" tab="mine" empty={["none", "none"]} />);
    expect(screen.getByText("Returned for correction")).toBeTruthy();
  });
});

describe("ApprovalsNav", () => {
  it("builds its links from the module path", () => {
    render(<ApprovalsNav basePath="/task/approvals" current="/task/approvals" />);
    expect(screen.getByRole("link", { name: "My requests" }).getAttribute("href")).toBe("/task/approvals/my-requests");
  });
});
