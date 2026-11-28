// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/seniority-level/actions/seniority-level-actions", () => ({ createSeniorityLevelAction: vi.fn(), updateSeniorityLevelAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createSeniorityLevelAction, updateSeniorityLevelAction } = await import("@/features/seniority-level/actions/seniority-level-actions");
const { notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { SeniorityLevelForm } = await import("@/features/seniority-level/components/seniority-level-form");

const level = { id: 4, campus_id: 1, name: "Assistant Manager", level_rank: 40, is_active: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SeniorityLevelForm", () => {
  it("shows shadcn FieldError messages for a blank name and a missing rank, and does not submit", async () => {
    const user = userEvent.setup();
    render(<SeniorityLevelForm />);
    await user.click(screen.getByRole("button", { name: "Create seniority level" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(await screen.findByText("Enter the rank.")).toBeTruthy();
    expect(createSeniorityLevelAction).not.toHaveBeenCalled();
  });

  it("refuses a rank of 0 with the schema's message and does not submit", async () => {
    const user = userEvent.setup();
    render(<SeniorityLevelForm />);
    await user.type(screen.getByLabelText("Name"), "Deputy");
    await user.type(screen.getByLabelText("Rank"), "0");
    await user.click(screen.getByRole("button", { name: "Create seniority level" }));
    expect(await screen.findByText("Enter a rank of at least 1.")).toBeTruthy();
    expect(createSeniorityLevelAction).not.toHaveBeenCalled();
  });

  it("creates with a real number for the rank and goes back to the list", async () => {
    createSeniorityLevelAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<SeniorityLevelForm />);
    await user.type(screen.getByLabelText("Name"), "Deputy Manager");
    await user.type(screen.getByLabelText("Rank"), "45");
    await user.click(screen.getByRole("button", { name: "Create seniority level" }));
    await waitFor(() => expect(createSeniorityLevelAction).toHaveBeenCalledWith({ name: "Deputy Manager", levelRank: 45 }));
    expect(notifySaved).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/settings/hrm/seniority");
  });

  it("edits: the stored values are shown, Active is checked, and deactivating sends isActive false", async () => {
    updateSeniorityLevelAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<SeniorityLevelForm record={level} />);
    expect(screen.getByLabelText("Name").value).toBe("Assistant Manager");
    expect(screen.getByLabelText("Rank").value).toBe("40");
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateSeniorityLevelAction).toHaveBeenCalledWith(4, { name: "Assistant Manager", levelRank: 40, isActive: false }));
  });

  it("shows the server message and stays on the form when the save is refused", async () => {
    updateSeniorityLevelAction.mockResolvedValue(actionError(errors.conflict("Another seniority level already has this rank.")));
    const user = userEvent.setup();
    render(<SeniorityLevelForm record={level} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/already has this rank/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("has the info dialog button in the card header", () => {
    render(<SeniorityLevelForm />);
    expect(screen.getByRole("button", { name: "About Seniority levels" })).toBeTruthy();
  });

  it("is read only without the Edit right: fields disabled and no save button", () => {
    render(<SeniorityLevelForm record={level} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Rank"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});
