// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/earn-type/actions/earn-type-actions", () => ({ createEarnTypeAction: vi.fn(), updateEarnTypeAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createEarnTypeAction, updateEarnTypeAction } = await import("@/features/earn-type/actions/earn-type-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { EarnTypeForm } = await import("@/features/earn-type/components/earn-type-form");

const earnings = { id: 3, campus_id: 1, name: "Earnings", kind: "EARNING", is_active: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("EarnTypeForm", () => {
  it("shows shadcn FieldError messages and does not submit an empty form", async () => {
    const user = userEvent.setup();
    render(<EarnTypeForm />);
    await user.click(screen.getByRole("button", { name: "Create earn type" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(createEarnTypeAction).not.toHaveBeenCalled();
  });

  it("creates with the typed name and the chosen kind, then goes back to the list", async () => {
    createEarnTypeAction.mockResolvedValue({ id: 9, name: "Bonus" });
    const user = userEvent.setup();
    render(<EarnTypeForm />);
    await user.type(screen.getByLabelText("Name"), "Bonus");
    await user.click(screen.getByLabelText("Kind"));
    await user.click(await screen.findByRole("option", { name: "Earning" }));
    await user.click(screen.getByRole("button", { name: "Create earn type" }));
    await waitFor(() => expect(createEarnTypeAction).toHaveBeenCalledWith({ name: "Bonus", kind: "EARNING" }));
    expect(notifySaved).toHaveBeenCalledWith(expect.objectContaining({ entity: "earn type", isEdit: false }));
    expect(push).toHaveBeenCalledWith("/settings/hrm/earn-types");
  });

  it("edits: Active is checked; deactivating sends isActive false", async () => {
    updateEarnTypeAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<EarnTypeForm record={earnings} />);
    const active = screen.getByRole("checkbox", { name: "Active" });
    expect(isChecked(active)).toBe(true);
    await user.click(active);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEarnTypeAction).toHaveBeenCalledWith(3, expect.objectContaining({ kind: "EARNING", isActive: false })));
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateEarnTypeAction.mockResolvedValue(actionError(errors.conflict("The kind cannot change because pay heads already use this earn type.")));
    const user = userEvent.setup();
    render(<EarnTypeForm record={earnings} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The kind cannot change");
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving and says a connection is needed while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<EarnTypeForm record={earnings} />);
    expect(isDisabled(screen.getByRole("button", { name: "Save changes" }))).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("requires a connection");
  });

  it("is read only without the Edit right", () => {
    render(<EarnTypeForm record={earnings} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
