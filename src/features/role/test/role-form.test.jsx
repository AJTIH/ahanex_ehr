// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/role/actions/role-actions", () => ({ createRoleAction: vi.fn(), updateRoleAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createRoleAction, updateRoleAction } = await import("@/features/role/actions/role-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { RoleForm } = await import("@/features/role/components/role-form");

const PERMISSIONS = [
  { id: 1, code: "USER.VIEW", module: "USER", description: "View users" },
  { id: 2, code: "USER.EDIT", module: "USER", description: "Edit users" },
];
const existing = { id: 4, code: "WARD_SUPERVISOR", name: "Ward Supervisor", description: "", is_active: 1, permissionIds: [1] };

function setOnline(value) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => value });
}

const activeBox = () => screen.queryByRole("checkbox", { name: "Active" });

beforeEach(() => setOnline(true));

describe("RoleForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<RoleForm permissions={PERMISSIONS} />);
    await user.click(screen.getByRole("button", { name: "Create role" }));

    expect(slotOf(await screen.findByText(/3–50 characters/))).toBe("field-error");
    expect(slotOf(screen.getByText("Enter a role name."))).toBe("field-error");
    expect(screen.getByLabelText("Code").getAttribute("aria-invalid")).toBe("true");
    expect(createRoleAction).not.toHaveBeenCalled();
  });

  it("submits through unwrapAction, toasts and returns to the list", async () => {
    createRoleAction.mockResolvedValue({ id: 9 });
    const user = userEvent.setup();
    render(<RoleForm permissions={PERMISSIONS} />);
    await user.type(screen.getByLabelText("Code"), "ward_supervisor");
    await user.type(screen.getByLabelText("Name"), "Ward Supervisor");
    await user.click(screen.getByRole("button", { name: "Create role" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/roles"));
    expect(createRoleAction).toHaveBeenCalledWith(
      expect.objectContaining({ code: "WARD_SUPERVISOR", name: "Ward Supervisor", permissionIds: [] }),
    );
    expect(notifySaved).toHaveBeenCalledWith({ entity: "role", name: "Ward Supervisor", isEdit: false });
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    createRoleAction.mockResolvedValue(actionError(errors.conflict("A role with this code already exists.")));
    const user = userEvent.setup();
    render(<RoleForm permissions={PERMISSIONS} />);
    await user.type(screen.getByLabelText("Code"), "VIEWER");
    await user.type(screen.getByLabelText("Name"), "Viewer");
    await user.click(screen.getByRole("button", { name: "Create role" }));

    expect(await screen.findByText("A role with this code already exists.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't save role", "A role with this code already exists.");
    expect(push).not.toHaveBeenCalled();
  });

  it("has no Active checkbox when creating (new roles start active)", () => {
    render(<RoleForm permissions={PERMISSIONS} />);
    expect(activeBox()).toBeNull();
  });

  it("disables submit and says so when offline", () => {
    setOnline(false);
    render(<RoleForm permissions={PERMISSIONS} />);
    expect(isDisabled(screen.getByRole("button", { name: "Create role" }))).toBe(true);
    expect(screen.getByText(/offline/)).toBeTruthy();
  });
});

describe("RoleForm — edit", () => {
  it("locks the code and shows the Active checkbox from is_active", () => {
    render(<RoleForm role={existing} permissions={PERMISSIONS} />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(isChecked(activeBox())).toBe(true);
  });

  it("starts unticked for an inactive role", () => {
    render(<RoleForm role={{ ...existing, is_active: 0 }} permissions={PERMISSIONS} />);
    expect(isChecked(activeBox())).toBe(false);
  });

  it("sends isActive=false when the Active box is cleared", async () => {
    updateRoleAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<RoleForm role={existing} permissions={PERMISSIONS} />);
    await user.click(activeBox());
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateRoleAction).toHaveBeenCalled());
    expect(updateRoleAction).toHaveBeenCalledWith(4, {
      name: "Ward Supervisor",
      description: "",
      isActive: false,
      permissionIds: [1],
    });
  });

  it("SUPER_ADMIN: Active and permissions are locked", () => {
    render(<RoleForm role={{ ...existing, code: "SUPER_ADMIN" }} permissions={PERMISSIONS} />);
    expect(isDisabled(activeBox())).toBe(true);
    expect(screen.getByText(/always holds every permission/)).toBeTruthy();
  });

  it("read-only viewers get no save button", () => {
    render(<RoleForm role={existing} permissions={PERMISSIONS} readOnly />);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
  });

  it("blocks a double submit while saving", async () => {
    let finish;
    updateRoleAction.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    render(<RoleForm role={existing} permissions={PERMISSIONS} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(isDisabled(await screen.findByRole("button", { name: "Saving..." }))).toBe(true);
    await act(async () => finish({ ok: true })); // settle the pending action before the test ends
    expect(updateRoleAction).toHaveBeenCalledTimes(1);
  });
});
