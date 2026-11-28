// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/approval/actions/reassign-actions", () => ({ retryExecutionAction: vi.fn() }));

const { ExecutionsTable } = await import("@/features/approval/components/executions-table");
const item = { id: 5, requestId: 90, requestNo: 7, kindLabel: "Probation confirmation", subjectSummary: "Emp No 1204 - Asha K", attempts: 2, lastError: "The term was closed after the request was approved.", finishedAt: "2026-11-24T10:00:00Z" };

describe("ExecutionsTable", () => {
  it("shows the last error text and the number of tries", () => {
    render(<ExecutionsTable items={[item]} canEdit />);
    expect(screen.getByText("The term was closed after the request was approved.")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("offers Run again only to someone who may edit", () => {
    const { rerender } = render(<ExecutionsTable items={[item]} canEdit />);
    expect(screen.getByRole("button", { name: /Run again: request 7/ })).toBeTruthy();
    rerender(<ExecutionsTable items={[item]} canEdit={false} />);
    expect(screen.queryByRole("button", { name: /Run again/ })).toBeNull();
  });

  it("says so when nothing failed", () => {
    render(<ExecutionsTable items={[]} canEdit />);
    expect(screen.getByText("No approved action has failed.")).toBeTruthy();
  });
});
