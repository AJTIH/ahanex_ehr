// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/building/actions/building-actions", () => ({ createBuildingAction: vi.fn(), updateBuildingAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createBuildingAction, updateBuildingAction } = await import("@/features/building/actions/building-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { BuildingForm } = await import("@/features/building/components/building-form");

const existing = { id: 40, organization_id: 1, organization_name: "Hospital", code: "BLD0001", name: "Main", level_number: 1, is_active: 1 };
const PROPS = { options: { organizations: [{ id: 1, name: "Hospital" }, { id: 2, name: "Dental College" }] } };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("BuildingForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<BuildingForm {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Create building" }));
    expect(slotOf(await screen.findByText("Enter a building name."))).toBe("field-error");
    expect(createBuildingAction).not.toHaveBeenCalled();
  });

  it("has a read-only generated code, submits, toasts and returns to the list", async () => {
    createBuildingAction.mockResolvedValue({ id: 9, code: "BLD0009" });
    const user = userEvent.setup();
    render(<BuildingForm {...PROPS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.type(screen.getByLabelText("Name"), "Main Block");
    await user.click(screen.getByRole("button", { name: "Create building" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/buildings"));
    expect(createBuildingAction).toHaveBeenCalledWith({ name: "Main Block", organizationId: null });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "building", name: "Main Block", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A building with this name already exists.";
    createBuildingAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<BuildingForm {...PROPS} />);
    await user.type(screen.getByLabelText("Name"), "Main");
    await user.click(screen.getByRole("button", { name: "Create building" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save building", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<BuildingForm {...PROPS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create building" }))).toBe(true);
  });
});

describe("BuildingForm — edit", () => {
  it("shows the generated code read-only and saves with isActive", async () => {
    updateBuildingAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<BuildingForm building={existing} {...PROPS} />);
    expect(screen.getByLabelText("Code").value).toBe("BLD0001");
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateBuildingAction).toHaveBeenCalledWith(40, { name: "Main", organizationId: 1, isActive: false }));
    expect(notifySaved).toHaveBeenCalledWith({ entity: "building", name: "Main", isEdit: true });
  });

  it("read-only: fields disabled and no save button", () => {
    render(<BuildingForm building={existing} {...PROPS} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
