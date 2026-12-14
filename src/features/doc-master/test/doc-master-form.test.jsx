// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isChecked, isDisabled, slotOf } from "../../../../test-support/dom.js";

const push = vi.fn();
const back = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back, refresh: vi.fn() }) }));
vi.mock("@/features/doc-master/actions/doc-master-actions", () => ({ createDocMasterAction: vi.fn(), updateDocMasterAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));

const { createDocMasterAction, updateDocMasterAction } = await import("@/features/doc-master/actions/doc-master-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DocMasterForm } = await import("@/features/doc-master/components/doc-master-form");

const stream = { id: 40, campus_id: 1, code: "ACADEMIC", name: "Academic", flag: 1, is_active: 1 };
const entity = { id: 7, campus_id: 1, code: "QMT", name: "Quilon Medical Trust", flag: 0, is_active: 1 };

const CODE_MESSAGE = "Enter 2 to 10 letters or digits, without spaces.";
const STREAM_FLAG = "Ask for the institution";
const GROUP_FLAG = "Validity dates required";

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DocMasterForm — create", () => {
  it("shows shadcn FieldError messages and does not submit invalid input", async () => {
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" />);
    await user.click(screen.getByRole("button", { name: "Create stream" }));
    expect(slotOf(await screen.findByText("Enter a name."))).toBe("field-error");
    expect(slotOf(screen.getByText(CODE_MESSAGE))).toBe("field-error");
    expect(createDocMasterAction).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("refuses a code with a space, 1 character or 11 characters", async () => {
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" />);
    await user.type(screen.getByLabelText("Name"), "New stream");
    for (const code of ["A B", "A", "ABCDEFGHIJK"]) {
      await user.clear(screen.getByLabelText("Code"));
      await user.type(screen.getByLabelText("Code"), code);
      await user.click(screen.getByRole("button", { name: "Create stream" }));
      expect(slotOf(await screen.findByText(CODE_MESSAGE))).toBe("field-error");
    }
    expect(createDocMasterAction).not.toHaveBeenCalled();
  });

  it("sends the code in upper case with the flag, toasts and returns to the list", async () => {
    createDocMasterAction.mockResolvedValue({ id: 9, code: "NEW" });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" />);
    await user.type(screen.getByLabelText("Code"), "new");
    await user.type(screen.getByLabelText("Name"), "New stream");
    await user.click(screen.getByRole("checkbox", { name: STREAM_FLAG }));
    await user.click(screen.getByRole("button", { name: "Create stream" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/doc/streams"));
    expect(createDocMasterAction).toHaveBeenCalledWith("streams", { code: "NEW", name: "New stream", flag: true });
    expect(updateDocMasterAction).not.toHaveBeenCalled();
    expect(notifySaved).toHaveBeenCalledWith({ entity: "stream", name: "New stream", isEdit: false });
  });

  it("the flag starts off and is sent as false when left alone", async () => {
    createDocMasterAction.mockResolvedValue({ id: 9, code: "OCC2" });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="groups" />);
    expect(isChecked(screen.getByRole("checkbox", { name: GROUP_FLAG }))).toBe(false);
    await user.type(screen.getByLabelText("Code"), "OCC2");
    await user.type(screen.getByLabelText("Name"), "Occasional two");
    await user.click(screen.getByRole("button", { name: "Create group" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/doc/groups"));
    expect(createDocMasterAction).toHaveBeenCalledWith("groups", { code: "OCC2", name: "Occasional two", flag: false });
  });

  it("offers the flag checkbox for streams and groups, each with its own label, and not for trusts and companies", () => {
    const { unmount } = render(<DocMasterForm masterKey="streams" />);
    expect(screen.getByRole("checkbox", { name: STREAM_FLAG })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: GROUP_FLAG })).toBeNull();
    unmount();

    const groups = render(<DocMasterForm masterKey="groups" />);
    expect(screen.getByRole("checkbox", { name: GROUP_FLAG })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: STREAM_FLAG })).toBeNull();
    groups.unmount();

    render(<DocMasterForm masterKey="legal-entities" />);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });

  it("a trust or company is sent with flag false", async () => {
    createDocMasterAction.mockResolvedValue({ id: 9, code: "QMT2" });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="legal-entities" />);
    await user.type(screen.getByLabelText("Code"), "qmt2");
    await user.type(screen.getByLabelText("Name"), "Second trust");
    await user.click(screen.getByRole("button", { name: "Create trust or company" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/doc/legal-entities"));
    expect(createDocMasterAction).toHaveBeenCalledWith("legal-entities", { code: "QMT2", name: "Second trust", flag: false });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "trust or company", name: "Second trust", isEdit: false });
  });

  it("has no Active checkbox when creating", () => {
    render(<DocMasterForm masterKey="streams" />);
    expect(screen.queryByRole("checkbox", { name: "Active" })).toBeNull();
  });

  it("shows the server's message inline and in a toast when the action refuses", async () => {
    const message = "A stream with this code already exists.";
    createDocMasterAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" />);
    await user.type(screen.getByLabelText("Code"), "ACADEMIC");
    await user.type(screen.getByLabelText("Name"), "Academic again");
    await user.click(screen.getByRole("button", { name: "Create stream" }));
    expect((await screen.findByText(message)).getAttribute("role")).toBe("alert");
    expect(notifyError).toHaveBeenCalledWith("Couldn't save stream", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("disables saving while offline and says why", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<DocMasterForm masterKey="streams" />);
    expect(isDisabled(screen.getByRole("button", { name: "Create stream" }))).toBe(true);
    expect(screen.getByRole("status").textContent).toMatch(/offline/);
  });

  it("Cancel goes back without saving", async () => {
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(createDocMasterAction).not.toHaveBeenCalled();
  });
});

describe("DocMasterForm — edit", () => {
  it("starts from the record and saves with the flag and isActive", async () => {
    updateDocMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" record={stream} />);
    expect(screen.getByLabelText("Code").value).toBe("ACADEMIC");
    expect(screen.getByLabelText("Name").value).toBe("Academic");
    expect(isChecked(screen.getByRole("checkbox", { name: STREAM_FLAG }))).toBe(true);
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDocMasterAction).toHaveBeenCalledWith("streams", 40, { code: "ACADEMIC", name: "Academic", flag: true, isActive: false }));
    expect(createDocMasterAction).not.toHaveBeenCalled();
    expect(notifySaved).toHaveBeenCalledWith({ entity: "stream", name: "Academic", isEdit: true });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings/doc/streams"));
  });

  it("reads an inactive record with the flag off, and can change the code, the name and the flag", async () => {
    updateDocMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" record={{ ...stream, flag: 0, is_active: 0 }} />);
    expect(isChecked(screen.getByRole("checkbox", { name: STREAM_FLAG }))).toBe(false);
    expect(isChecked(screen.getByRole("checkbox", { name: "Active" }))).toBe(false);
    await user.clear(screen.getByLabelText("Code"));
    await user.type(screen.getByLabelText("Code"), "acad");
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Academics");
    await user.click(screen.getByRole("checkbox", { name: STREAM_FLAG }));
    await user.click(screen.getByRole("checkbox", { name: "Active" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDocMasterAction).toHaveBeenCalledWith("streams", 40, { code: "ACAD", name: "Academics", flag: true, isActive: true }));
  });

  it("a trust or company has Active but no flag checkbox on edit", async () => {
    updateDocMasterAction.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="legal-entities" record={entity} />);
    expect(screen.getAllByRole("checkbox").map((box) => box.id)).toEqual(["isActive"]);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateDocMasterAction).toHaveBeenCalledWith("legal-entities", 7, { code: "QMT", name: "Quilon Medical Trust", flag: false, isActive: true }));
  });

  it("shows the server's message when the update is refused and stays on the page", async () => {
    const message = "A stream with this name already exists.";
    updateDocMasterAction.mockResolvedValue(actionError(errors.conflict(message)));
    const user = userEvent.setup();
    render(<DocMasterForm masterKey="streams" record={stream} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByText(message)).getAttribute("role")).toBe("alert");
    expect(notifyError).toHaveBeenCalledWith("Couldn't save stream", message);
    expect(push).not.toHaveBeenCalled();
  });

  it("read-only: fields and checkboxes disabled, no save button, Back instead of Cancel", () => {
    render(<DocMasterForm masterKey="streams" record={stream} readOnly />);
    expect(isDisabled(screen.getByLabelText("Code"))).toBe(true);
    expect(isDisabled(screen.getByLabelText("Name"))).toBe(true);
    expect(isDisabled(screen.getByRole("checkbox", { name: STREAM_FLAG }))).toBe(true);
    expect(isDisabled(screen.getByRole("checkbox", { name: "Active" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("disables saving while offline", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    render(<DocMasterForm masterKey="streams" record={stream} />);
    expect(isDisabled(screen.getByRole("button", { name: "Save changes" }))).toBe(true);
  });
});
