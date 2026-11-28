// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/features/audit/actions/audit-actions", () => ({ auditDetailAction: vi.fn() }));

const { auditDetailAction } = await import("@/features/audit/actions/audit-actions");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { AuditDetailsButton } = await import("@/features/audit/components/audit-details-button");

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const openIt = async (user) => {
  render(<AuditDetailsButton id={42} />);
  await user.click(screen.getByRole("button", { name: "Details of audit entry 42" }));
};

beforeEach(() => vi.clearAllMocks());

describe("AuditDetailsButton", () => {
  it("fetches nothing until the dialog is opened", () => {
    render(<AuditDetailsButton id={42} />);
    expect(auditDetailAction).not.toHaveBeenCalled();
  });

  it("loads the entry on open and shows before and after values", async () => {
    auditDetailAction.mockResolvedValue({ eventType: "UPDATE", summary: "Changed a role", oldValues: { name: "Old" }, newValues: { name: "New" } });
    await openIt(setup());
    expect(await screen.findByText("Changed a role")).toBeTruthy();
    expect(auditDetailAction).toHaveBeenCalledWith(42);
    expect(screen.getByRole("region", { name: "Before" }).textContent).toContain('"name": "Old"');
    expect(screen.getByRole("region", { name: "After" }).textContent).toContain('"name": "New"');
  });

  it("says so when no values were recorded", async () => {
    auditDetailAction.mockResolvedValue({ eventType: "LOGIN_SUCCESS", summary: "Signed in", oldValues: null, newValues: null });
    await openIt(setup());
    expect(await screen.findByText(/No before \/ after values were recorded/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Before" })).toBeNull();
  });

  it("shows a dash on the side that has no values", async () => {
    auditDetailAction.mockResolvedValue({ eventType: "CREATE", summary: "Added", oldValues: null, newValues: { a: 1 } });
    await openIt(setup());
    await screen.findByText("Added");
    expect(screen.getByRole("region", { name: "Before" }).textContent).toContain("—");
  });

  it("shows the server's message when the entry cannot be loaded", async () => {
    auditDetailAction.mockResolvedValue(actionError(errors.forbidden("You may not view the audit trail.")));
    await openIt(setup());
    expect((await screen.findByRole("alert")).textContent).toContain("You may not view the audit trail.");
  });
});
