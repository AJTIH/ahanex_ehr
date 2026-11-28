// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/hooks/use-online-status", () => ({ useOnlineStatus: () => true }));
vi.mock("@/lib/notify", () => ({ notifyError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/features/approval/actions/request-actions", () => ({ decideAction: vi.fn(async () => ({ requestId: 1, status: "PENDING" })) }));

const { DecisionPanel } = await import("@/features/approval/components/decision-panel");
const { decideAction } = await import("@/features/approval/actions/request-actions");

const stage = (stageType) => ({ stageNo: 1, name: "HoD approval", stageType });
beforeEach(() => vi.clearAllMocks());

describe("DecisionPanel", () => {
  it("offers Approve, Return and Reject on an Approval stage", () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Return for correction" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
  });

  it("offers only Mark as reviewed and Return on a Review stage (no Reject)", () => {
    render(<DecisionPanel assignmentId={9} stage={stage("REVIEW")} />);
    expect(screen.getByRole("button", { name: "Mark as reviewed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Return for correction" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("offers only Acknowledge on an Acknowledgement stage", () => {
    render(<DecisionPanel assignmentId={9} stage={stage("ACKNOWLEDGEMENT")} />);
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reject|Return/ })).toBeNull();
  });

  it("will not reject or return without a comment, and does not call the action", async () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} />);
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Write a comment so the requester knows why.")).toBeTruthy();
    expect(decideAction).not.toHaveBeenCalled();
  });

  it("approves without a comment and sends the outcome with the assignment id", async () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(decideAction).toHaveBeenCalledWith(9, { outcome: "APPROVED", comment: "" });
  });

  it("rejects with the typed comment", async () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} />);
    await userEvent.type(screen.getByLabelText(/Comment/), "Not ready");
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(decideAction).toHaveBeenCalledWith(9, { outcome: "REJECTED", comment: "Not ready" });
  });
});

describe("DecisionPanel - a date set with the approval (probation confirmation)", () => {
  const dateField = { name: "confirmedOn", label: "Confirmation date", hint: "The day the employee is confirmed on.", min: "2026-08-24", defaultValue: "2026-11-24" };

  it("shows the date, starting at the probation end date, only where Approve is a choice", () => {
    const { unmount } = render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} dateField={dateField} />);
    expect(screen.getByLabelText("Confirmation date").value).toBe("2026-11-24");
    expect(screen.getByLabelText("Confirmation date").min).toBe("2026-08-24");
    unmount();
    render(<DecisionPanel assignmentId={9} stage={stage("ACKNOWLEDGEMENT")} dateField={dateField} />);
    expect(screen.queryByLabelText("Confirmation date")).toBeNull();
  });

  it("sends the chosen date with the approval", async () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} dateField={dateField} />);
    const input = screen.getByLabelText("Confirmation date");
    await userEvent.clear(input);
    await userEvent.type(input, "2026-11-30");
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(decideAction).toHaveBeenCalledWith(9, { outcome: "APPROVED", comment: "", fields: { confirmedOn: "2026-11-30" } });
  });

  it("will not approve with the date cleared, and sends no date with a rejection", async () => {
    render(<DecisionPanel assignmentId={9} stage={stage("APPROVAL")} dateField={dateField} />);
    await userEvent.clear(screen.getByLabelText("Confirmation date"));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/Choose the confirmation date/)).toBeTruthy();
    expect(decideAction).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Comment/), "Not ready");
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(decideAction).toHaveBeenCalledWith(9, { outcome: "REJECTED", comment: "Not ready" }); // no `fields`
  });
});

