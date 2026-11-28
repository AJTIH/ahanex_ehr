// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/room/actions/room-actions", () => ({ createRoomAction: vi.fn(), updateRoomAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createRoomAction, updateRoomAction } = await import("@/features/room/actions/room-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { RoomForm } = await import("@/features/room/components/room-form");

const OPTIONS = { floors: [{ id: 1, name: "Parent One" }] };
const existing = { id: 40, floor_id: 7, parent_name: "Parent One", code: "RM0001", name: "Main", level_number: 1, is_active: 1 };
const PROPS = { options: OPTIONS };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("RoomForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<RoomForm options={{ floors: [{ id: 1, name: "A" }, { id: 2, name: "B" }] }} />);
    await user.click(screen.getByRole("button", { name: "Create room" }));
    expect(slotOf(await screen.findByText("Enter a room name."))).toBe("field-error");
    expect(screen.getByText("Choose a floor.")).toBeTruthy();
    expect(createRoomAction).not.toHaveBeenCalled();
  });

  it("has a read-only generated code, submits, toasts and returns to the list", async () => {
    createRoomAction.mockResolvedValue({ id: 9, code: "RM0009" });
    const user = userEvent.setup();
    render(<RoomForm {...PROPS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.type(screen.getByLabelText("Name"), "Main Block");
    await user.click(screen.getByRole("button", { name: "Create room" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/rooms"));
    expect(createRoomAction).toHaveBeenCalledWith({ floorId: 1, name: "Main Block",  });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "room", name: "Main Block", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A room with this name already exists.";
    createRoomAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<RoomForm {...PROPS} />);
    await user.type(screen.getByLabelText("Name"), "Main");
    await user.click(screen.getByRole("button", { name: "Create room" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save room", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<RoomForm {...PROPS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create room" }))).toBe(true);
  });
});

describe("RoomForm — edit", () => {
  it("shows the generated code read-only and saves with isActive", async () => {
    updateRoomAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<RoomForm room={existing} {...PROPS} />);
    expect(screen.getByLabelText("Code").value).toBe("RM0001");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(screen.getByLabelText("Floor").value).toBe("Parent One");
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateRoomAction).toHaveBeenCalledWith(40, { name: "Main",  isActive: false }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "room", name: "Main", isEdit: true });
  });

  it("read-only: fields disabled and no save button", () => {
    render(<RoomForm room={existing} {...PROPS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
