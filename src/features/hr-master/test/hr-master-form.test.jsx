// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/hr-master/actions/hr-master-actions", () => ({ createHrMasterAction: vi.fn(), updateHrMasterAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createHrMasterAction, updateHrMasterAction } = await import("@/features/hr-master/actions/hr-master-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { HrMasterForm } = await import("@/features/hr-master/components/hr-master-form");

const religion = { id: 3, campus_id: 1, name: "Hindu", parent_id: null, parent_name: null, extra: null, is_active: 1 };
const locality = { id: 9, campus_id: 1, name: "Edanad", parent_id: 5, parent_name: "Kollam", extra: "691001", is_active: 1 };
const districts = [{ id: 5, name: "Kollam", is_active: 1 }, { id: 6, name: "Old district", is_active: 0 }];

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("HrMasterForm — a flat list (religions)", () => {
  it("shows a shadcn FieldError for a blank name and does not submit", async () => {
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="religions" />);
    await user.click(screen.getByRole("button", { name: "Create religion" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(createHrMasterAction).not.toHaveBeenCalled();
  });

  it("has no parent and no PIN field, and no Active checkbox when creating", () => {
    render(<HrMasterForm masterKey="religions" />);
    expect(screen.queryByLabelText("Nationality")).toBeNull();
    expect(screen.queryByLabelText("PIN code")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Active" })).toBeNull();
  });

  it("creates with a trimmed name, tells the user and goes back to the list", async () => {
    createHrMasterAction.mockResolvedValue({ id: 4, name: "Sikh" });
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="religions" />);
    await user.type(screen.getByLabelText("Name"), "  Sikh ");
    await user.click(screen.getByRole("button", { name: "Create religion" }));
    await waitFor(() => expect(createHrMasterAction).toHaveBeenCalledWith("religions", { name: "Sikh", parentId: null, extra: null }));
    expect(notifySaved).toHaveBeenCalledWith(expect.objectContaining({ entity: "religion", name: "Sikh", isEdit: false }));
    expect(push).toHaveBeenCalledWith("/settings/hrm/masters/religions");
  });

  it("shows the server's message when the name is already taken and stays on the form", async () => {
    createHrMasterAction.mockResolvedValue(actionError(errors.conflict("A religion with this name already exists.")));
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="religions" />);
    await user.type(screen.getByLabelText("Name"), "Hindu");
    await user.click(screen.getByRole("button", { name: "Create religion" }));
    expect((await screen.findByRole("alert")).textContent).toContain("A religion with this name already exists.");
    expect(notifyError).toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("edits: Active is shown and checked, and deactivating sends isActive false", async () => {
    updateHrMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="religions" record={religion} />);
    const active = screen.getByRole("checkbox", { name: "Active" });
    expect(isChecked(active)).toBe(true);
    await user.click(active);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateHrMasterAction).toHaveBeenCalledWith("religions", 3, { name: "Hindu", parentId: null, extra: null, isActive: false }));
  });

  it("is read only for a user without the Edit right", () => {
    render(<HrMasterForm masterKey="religions" record={religion} readOnly />);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });
});

describe("HrMasterForm — a list with a parent and a PIN code (localities)", () => {
  it("asks for the district and says so when it is missing", async () => {
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="localities" parents={districts} />);
    expect(screen.getByText("District")).toBeTruthy();
    await user.type(screen.getByLabelText("Name"), "Edanad");
    await user.click(screen.getByRole("button", { name: "Create locality" }));
    expect(slotOf(await screen.findByText("Choose a district."))).toBe("field-error");
    expect(createHrMasterAction).not.toHaveBeenCalled();
  });

  it("refuses a PIN code that is not 6 digits or starts with 0", async () => {
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="localities" record={locality} parents={districts} />);
    for (const pin of ["12345", "012345", "12A456"]) {
      await user.clear(screen.getByLabelText("PIN code"));
      await user.type(screen.getByLabelText("PIN code"), pin);
      await user.click(screen.getByRole("button", { name: "Save changes" }));
      expect(slotOf(await screen.findByText("Enter a 6-digit PIN code that does not start with 0."))).toBe("field-error");
    }
    expect(updateHrMasterAction).not.toHaveBeenCalled();
  });

  it("keeps the current parent on edit and sends it with the PIN code", async () => {
    updateHrMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="localities" record={locality} parents={districts} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateHrMasterAction).toHaveBeenCalledWith("localities", 9, { name: "Edanad", parentId: 5, extra: "691001", isActive: true }));
  });

  it("lets the PIN code be left empty and sends null", async () => {
    updateHrMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<HrMasterForm masterKey="localities" record={{ ...locality, extra: null }} parents={districts} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateHrMasterAction).toHaveBeenCalledWith("localities", 9, expect.objectContaining({ extra: null })));
  });
});
