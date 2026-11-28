// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/floor/actions/floor-actions", () => ({ createFloorAction: vi.fn(), updateFloorAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createFloorAction, updateFloorAction } = await import("@/features/floor/actions/floor-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { FloorForm } = await import("@/features/floor/components/floor-form");

const OPTIONS = { buildings: [{ id: 1, name: "Parent One" }] };
const existing = { id: 40, building_id: 7, parent_name: "Parent One", code: "FLR0001", name: "Main", level_number: 1, is_active: 1 };
const PROPS = { options: OPTIONS };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("FloorForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<FloorForm options={{ buildings: [{ id: 1, name: "A" }, { id: 2, name: "B" }] }} />);
    await user.click(screen.getByRole("button", { name: "Create floor" }));
    expect(slotOf(await screen.findByText("Enter a floor name."))).toBe("field-error");
    expect(screen.getByText("Choose a building.")).toBeTruthy();
    expect(createFloorAction).not.toHaveBeenCalled();
  });

  it("has a read-only generated code, submits, toasts and returns to the list", async () => {
    createFloorAction.mockResolvedValue({ id: 9, code: "FLR0009" });
    const user = userEvent.setup();
    render(<FloorForm {...PROPS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.type(screen.getByLabelText("Name"), "Main Block");
    await user.clear(screen.getByLabelText("Level"));
    await user.type(screen.getByLabelText("Level"), "2");
    await user.click(screen.getByRole("button", { name: "Create floor" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/floors"));
    expect(createFloorAction).toHaveBeenCalledWith({ buildingId: 1, name: "Main Block", levelNumber: 2, });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "floor", name: "Main Block", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A floor with this name already exists.";
    createFloorAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<FloorForm {...PROPS} />);
    await user.type(screen.getByLabelText("Name"), "Main");
    await user.click(screen.getByRole("button", { name: "Create floor" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save floor", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<FloorForm {...PROPS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create floor" }))).toBe(true);
  });
});

describe("FloorForm — edit", () => {
  it("shows the generated code read-only and saves with isActive", async () => {
    updateFloorAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<FloorForm floor={existing} {...PROPS} />);
    expect(screen.getByLabelText("Code").value).toBe("FLR0001");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(screen.getByLabelText("Building").value).toBe("Parent One");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateFloorAction).toHaveBeenCalledWith(40, { name: "Main", levelNumber: 1, isActive: false }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "floor", name: "Main", isEdit: true });
  });

  it("read-only: fields disabled and no save button", () => {
    render(<FloorForm floor={existing} {...PROPS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
