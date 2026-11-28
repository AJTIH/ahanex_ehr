// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/features/doc-category/actions/doc-category-actions", () => ({
  createDocCategoryAction: vi.fn(),
  updateDocCategoryAction: vi.fn(),
  moveDocCategoryAction: vi.fn(),
}));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createDocCategoryAction, updateDocCategoryAction, moveDocCategoryAction } = await import("@/features/doc-category/actions/doc-category-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DocCategoryDialog } = await import("@/features/doc-category/components/doc-category-dialog");

const onClose = vi.fn();
const ADD_SUB = { mode: "add", levelName: "sub category", parentId: 1, parentName: "Land & Property" };
const ADD_MASTER = { mode: "add", levelName: "master category", parentId: null, parentName: null };
const EDIT_SUB = { mode: "edit", levelName: "sub category", category: { id: 11, parentId: 1, levelNo: 2, categoryNo: null, name: "Title deeds", isActive: true } };

const show = (target) => render(<DocCategoryDialog target={target} onClose={onClose} />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DocCategoryDialog — add", () => {
  it("says where the new category goes", () => {
    const { unmount } = show(ADD_SUB);
    expect(screen.getByRole("heading", { name: "Add sub category" })).toBeTruthy();
    expect(screen.getByText('It will be added under "Land & Property".')).toBeTruthy();
    unmount();
    show(ADD_MASTER);
    expect(screen.getByRole("heading", { name: "Add master category" })).toBeTruthy();
    expect(screen.getByText("It gets the next category number when you save.")).toBeTruthy();
  });

  it("has no Active checkbox and no move buttons", () => {
    show(ADD_SUB);
    expect(screen.queryByRole("checkbox", { name: "Active" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move down" })).toBeNull();
  });

  it("shows the shadcn FieldError message and does not submit a blank name", async () => {
    const user = userEvent.setup();
    show(ADD_SUB);
    await user.click(screen.getByRole("button", { name: "Add sub category" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(createDocCategoryAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends the parent and the trimmed name, toasts, refreshes the tree and closes", async () => {
    createDocCategoryAction.mockResolvedValue({ id: 200, levelNo: 2, categoryNo: null });
    const user = userEvent.setup();
    show(ADD_SUB);
    await user.type(screen.getByLabelText("Name"), " Sketches ");
    await user.click(screen.getByRole("button", { name: "Add sub category" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createDocCategoryAction).toHaveBeenCalledWith({ parentId: 1, name: "Sketches" });
    expect(updateDocCategoryAction).not.toHaveBeenCalled();
    expect(notifySaved).toHaveBeenCalledWith({ entity: "sub category", name: "Sketches", isEdit: false });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a master category is sent without a parent", async () => {
    createDocCategoryAction.mockResolvedValue({ id: 201, levelNo: 1, categoryNo: 16 });
    const user = userEvent.setup();
    show(ADD_MASTER);
    await user.type(screen.getByLabelText("Name"), "Trademarks");
    await user.click(screen.getByRole("button", { name: "Add master category" }));
    await waitFor(() => expect(createDocCategoryAction).toHaveBeenCalledWith({ parentId: null, name: "Trademarks" }));
  });

  it("shows the server's message inline and in a toast, and stays open, when the action refuses", async () => {
    const message = "This name is already used at this level.";
    createDocCategoryAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    show(ADD_SUB);
    await user.type(screen.getByLabelText("Name"), "Title deeds");
    await user.click(screen.getByRole("button", { name: "Add sub category" }));
    expect((await screen.findByText(message)).getAttribute("role")).toBe("alert");
    expect(notifyError).toHaveBeenCalledWith("Couldn't save sub category", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("disables saving while offline and says why", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    show(ADD_SUB);
    expect(isDisabled(screen.getByRole("button", { name: "Add sub category" }))).toBe(true);
    expect(screen.getByRole("status").textContent).toMatch(/offline/);
  });

  it("Cancel closes without saving", async () => {
    const user = userEvent.setup();
    show(ADD_SUB);
    await user.type(screen.getByLabelText("Name"), "Half typed");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(createDocCategoryAction).not.toHaveBeenCalled();
  });
});

describe("DocCategoryDialog — edit", () => {
  it("starts from the category and saves the new name with isActive", async () => {
    updateDocCategoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    show(EDIT_SUB);
    expect(screen.getByRole("heading", { name: "Edit sub category" })).toBeTruthy();
    expect(screen.getByLabelText("Name").value).toBe("Title deeds");
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Deeds of title");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(updateDocCategoryAction).toHaveBeenCalledWith(11, { name: "Deeds of title", isActive: true });
    expect(createDocCategoryAction).not.toHaveBeenCalled();
    expect(notifySaved).toHaveBeenCalledWith({ entity: "sub category", name: "Deeds of title", isEdit: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("deactivates by clearing Active", async () => {
    updateDocCategoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    show(EDIT_SUB);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDocCategoryAction).toHaveBeenCalledWith(11, { name: "Title deeds", isActive: false }));
  });

  it("reads an inactive category as unchecked and can activate it", async () => {
    updateDocCategoryAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    show({ ...EDIT_SUB, category: { ...EDIT_SUB.category, isActive: false } });
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(false);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDocCategoryAction).toHaveBeenCalledWith(11, { name: "Title deeds", isActive: true }));
  });

  it("shows the server's refusal (active children) and stays open", async () => {
    const message = "Deactivate the 2 active categories under it first.";
    updateDocCategoryAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    show(EDIT_SUB);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByText(message)).getAttribute("role")).toBe("alert");
    expect(notifyError).toHaveBeenCalledWith("Couldn't save sub category", message);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Move up and Move down call the move action, refresh the tree and keep the dialog open", async () => {
    moveDocCategoryAction.mockResolvedValue({ moved: true });
    const user = userEvent.setup();
    show(EDIT_SUB);
    await user.click(screen.getByRole("button", { name: "Move up" }));
    await waitFor(() => expect(moveDocCategoryAction).toHaveBeenCalledWith(11, { direction: "up" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDisabled(screen.getByRole("button", { name: "Move down" }))).toBe(false));
    await user.click(screen.getByRole("button", { name: "Move down" }));
    await waitFor(() => expect(moveDocCategoryAction).toHaveBeenLastCalledWith(11, { direction: "down" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(updateDocCategoryAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows the server's message when a move is refused", async () => {
    const message = "You do not have permission to do this.";
    moveDocCategoryAction.mockResolvedValue(actionError(errors.forbidden(message)));
    const user = userEvent.setup();
    show(EDIT_SUB);
    await user.click(screen.getByRole("button", { name: "Move up" }));
    expect((await screen.findByText(message)).getAttribute("role")).toBe("alert");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("disables saving and moving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    show(EDIT_SUB);
    for (const name of ["Save changes", "Move up", "Move down"]) expect(isDisabled(screen.getByRole("button", { name }))).toBe(true);
  });
});
