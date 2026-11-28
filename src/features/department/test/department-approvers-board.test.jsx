// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/common/pending-link-icon", () => ({ PendingLinkIcon: () => null }));

const { DepartmentApproversBoard } = await import("@/features/department/components/department-approvers-board");

const dept = (patch = {}) => ({ id: 1, name: "Billing", organizationName: "TMH", departmentHeadName: null, heads: [], incharges: [], acting: [], ...patch });
const row = (patch = {}) => ({ who: "Asha K", from: "2026-01-01", to: null, state: "IN_FORCE", kind: "HEAD", ...patch });

describe("DepartmentApproversBoard", () => {
  it("shows the Accounts head for Billing as 'Head of Accounts'", () => {
    render(<DepartmentApproversBoard canManage items={[dept({ heads: [row({ who: "Head of Accounts" })] })]} />);
    expect(screen.getByText("Head of Accounts")).toBeTruthy();
  });

  it("marks a row that starts later with its start date", () => {
    render(<DepartmentApproversBoard canManage items={[dept({ incharges: [row({ who: "Ravi", state: "FUTURE", from: "2026-12-01", kind: "INCHARGE" })] })]} />);
    expect(screen.getByText("from 2026-12-01")).toBeTruthy();
  });

  it("falls back to the department record's head when no head row exists", () => {
    render(<DepartmentApproversBoard canManage items={[dept({ departmentHeadName: "Dr. Mathew" })]} />);
    expect(screen.getByText("Dr. Mathew (department record)")).toBeTruthy();
  });

  it("offers Manage with the right to edit, and only View without it", () => {
    const { rerender } = render(<DepartmentApproversBoard canManage items={[dept()]} />);
    expect(within(screen.getByRole("row", { name: /Billing/ })).getByRole("link", { name: /Manage heads and incharges of Billing/ }).getAttribute("href")).toBe("/department-approvers/1");
    rerender(<DepartmentApproversBoard canManage={false} items={[dept()]} />);
    expect(screen.getByRole("link", { name: /View heads and incharges of Billing/ })).toBeTruthy();
  });
});
