// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { isDisabled, slotOf } from "../../../../test-support/dom.js";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, back: vi.fn(), refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/features/document/actions/document-actions", () => ({ addDocumentVersionAction: vi.fn(), setDocumentArchivedAction: vi.fn(), approveDocumentAction: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn() }));
// The uploader has its own test; here the test reports ready files and "still uploading" by hand.
vi.mock("@/features/document/components/document-files-uploader", () => ({
  DocumentFilesUploader: ({ onChange, onBusy, invalid }) => (
    <div data-testid="uploader" data-invalid={String(Boolean(invalid))}>
      <button type="button" onClick={() => onChange([201, 202])}>fake: two files ready</button>
      <button type="button" onClick={() => onBusy(true)}>fake: uploading</button>
      <button type="button" onClick={() => onBusy(false)}>fake: uploads done</button>
    </div>
  ),
}));

const { addDocumentVersionAction, approveDocumentAction, setDocumentArchivedAction } = await import("@/features/document/actions/document-actions");
const { notifyError, notifySaved } = await import("@/lib/notify");
const { actionError } = await import("@/lib/action-result");
const { errors } = await import("@/lib/errors");
const { DocumentActionsBar } = await import("@/features/document/components/document-actions-bar");

const NO = "DOC-2026-000007";
const doc = (patch = {}) => ({ id: 9, document_no: NO, title: "Fire NOC", status: "DRAFT", is_archived: 0, is_secure: 0, current_version_no: 2, ...patch });
const show = ({ canAdd = true, canEdit = true, ...patch } = {}) => render(<DocumentActionsBar document={doc(patch)} canAdd={canAdd} canEdit={canEdit} />);
const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const button = (name) => screen.queryByRole("button", { name });
const editLink = () => screen.queryByRole("link", { name: "Edit details" });
// What the bar offers, in one line: [Add new version, Edit details, Archive, Restore].
const offered = () => [button("Add new version"), editLink(), button("Archive"), button("Restore")].map((element) => element !== null);
const confirmBox = () => screen.getByRole("alertdialog");
const versionBox = () => screen.getByRole("dialog");

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("DocumentActionsBar — which buttons are offered", () => {
  it("renders nothing for a user who may neither add nor edit", () => {
    const { container } = show({ canAdd: false, canEdit: false });
    expect(container.innerHTML).toBe("");
  });

  it("a draft, with both rights: Add new version, Edit details and Archive", () => {
    show();
    expect(offered()).toEqual([true, true, true, false]);
    expect(editLink().getAttribute("href")).toBe("/doc/documents/9/edit");
  });

  it("the Add right alone: only Add new version", () => {
    show({ canEdit: false });
    expect(offered()).toEqual([true, false, false, false]);
  });

  it("the Edit right alone: Edit details and Archive, no new version", () => {
    show({ canAdd: false });
    expect(offered()).toEqual([false, true, true, false]);
  });

  it("an APPROVED document cannot be edited, but still takes a version and can be archived", () => {
    show({ status: "APPROVED" });
    expect(offered()).toEqual([true, false, true, false]);
  });

  it("Approve is offered for a draft to a user who may edit, and for nothing else", () => {
    const first = show();
    expect(button("Approve")).not.toBeNull();
    first.unmount();
    for (const patch of [{ status: "APPROVED" }, { is_archived: 1 }, { canEdit: false }]) {
      const { unmount } = show(patch);
      expect(button("Approve"), JSON.stringify(patch)).toBeNull();
      unmount();
    }
  });

  it("Approve approves the draft, toasts and refreshes the page; a refusal is shown", async () => {
    approveDocumentAction.mockResolvedValueOnce({ id: 9, status: "APPROVED" });
    const user = setup();
    show();
    await user.click(button("Approve"));
    await waitFor(() => expect(approveDocumentAction).toHaveBeenCalledWith(9));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: `${NO} approved`, isEdit: true });
    approveDocumentAction.mockResolvedValueOnce(actionError(errors.conflict("Only a draft can be approved.")));
    await user.click(button("Approve"));
    expect(await screen.findByText("Only a draft can be approved.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalled();
  });

  it("an archived document offers Restore only, whatever its status", () => {
    for (const patch of [{ is_archived: 1 }, { is_archived: "1", status: "APPROVED" }]) {
      const { unmount } = show(patch);
      expect(offered(), JSON.stringify(patch)).toEqual([false, false, false, true]);
      unmount();
    }
  });

  it("an archived document offers nothing to a user with the Add right only", () => {
    const { container } = show({ is_archived: 1, canEdit: false });
    expect(offered()).toEqual([false, false, false, false]);
    expect(container.querySelectorAll("button, a")).toHaveLength(0);
  });

  it("while offline the buttons that write are disabled (the Edit link only opens a page)", () => {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
    show();
    expect(isDisabled(button("Add new version"))).toBe(true);
    expect(isDisabled(button("Archive"))).toBe(true);
    expect(editLink()).not.toBeNull();
  });
});

describe("DocumentActionsBar — archive and restore", () => {
  it("asks first, and says that nothing is deleted", async () => {
    const user = setup();
    show();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(button("Archive"));
    expect(within(confirmBox()).getByRole("heading", { name: `Archive ${NO}?` })).toBeTruthy();
    expect(within(confirmBox()).getByText(/Nothing is deleted/)).toBeTruthy();
    expect(setDocumentArchivedAction).not.toHaveBeenCalled();
  });

  it("Cancel closes the question without archiving", async () => {
    const user = setup();
    show();
    await user.click(button("Archive"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(setDocumentArchivedAction).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("confirming archives the document, closes the question, toasts and refreshes the page", async () => {
    setDocumentArchivedAction.mockResolvedValue({ ok: true });
    const user = setup();
    show();
    await user.click(button("Archive"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(setDocumentArchivedAction).toHaveBeenCalledTimes(1);
    expect(setDocumentArchivedAction).toHaveBeenCalledWith(9, true);
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: `${NO} archived`, isEdit: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(notifyError).not.toHaveBeenCalled();
  });

  it("an archived document is restored the same way", async () => {
    setDocumentArchivedAction.mockResolvedValue({ ok: true });
    const user = setup();
    show({ is_archived: 1 });
    await user.click(button("Restore"));
    expect(within(confirmBox()).getByRole("heading", { name: `Restore ${NO}?` })).toBeTruthy();
    expect(within(confirmBox()).getByText("The document comes back into the normal list.")).toBeTruthy();
    await user.click(within(confirmBox()).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(setDocumentArchivedAction).toHaveBeenCalledWith(9, false);
    expect(notifySaved).toHaveBeenCalledWith({ entity: "document", name: `${NO} restored`, isEdit: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a refusal keeps the question open and shows the server's message in it", async () => {
    const message = "You need the secure-document right for this.";
    setDocumentArchivedAction.mockResolvedValue(actionError(errors.forbidden(message)));
    const user = setup();
    show();
    await user.click(button("Archive"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Archive" }));
    expect((await within(confirmBox()).findByRole("alert")).textContent).toBe(message);
    expect(notifyError).toHaveBeenCalledWith("Couldn't archive the document", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    // Still open, and usable again.
    await waitFor(() => expect(isDisabled(within(confirmBox()).getByRole("button", { name: "Archive" }))).toBe(false));
  });

  it("a second try after a refusal clears the message and goes through", async () => {
    setDocumentArchivedAction.mockResolvedValueOnce(actionError(errors.conflict("Try again."))).mockResolvedValueOnce({ ok: true });
    const user = setup();
    show();
    await user.click(button("Archive"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Archive" }));
    await within(confirmBox()).findByText("Try again.");
    await user.click(await within(confirmBox()).findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(setDocumentArchivedAction).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a refused restore is reported as a restore", async () => {
    setDocumentArchivedAction.mockResolvedValue(actionError(errors.forbidden("No.")));
    const user = setup();
    show({ is_archived: 1 });
    await user.click(button("Restore"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Restore" }));
    await within(confirmBox()).findByText("No.");
    expect(notifyError).toHaveBeenCalledWith("Couldn't restore the document", "No.");
  });

  it("while the action is on its way both buttons are disabled, so it cannot be sent twice", async () => {
    let finish;
    setDocumentArchivedAction.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = setup();
    show();
    await user.click(button("Archive"));
    await user.click(within(confirmBox()).getByRole("button", { name: "Archive" }));
    const working = await within(confirmBox()).findByRole("button", { name: "Working..." });
    expect(isDisabled(working)).toBe(true);
    expect(isDisabled(within(confirmBox()).getByRole("button", { name: "Cancel" }))).toBe(true);
    expect(setDocumentArchivedAction).toHaveBeenCalledTimes(1);
    finish({ ok: true });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("DocumentActionsBar — add a new version", () => {
  const open = async (user) => {
    await user.click(button("Add new version"));
    return versionBox();
  };
  const submit = (user) => user.click(within(versionBox()).getByRole("button", { name: "Add version" }));

  it("opens a dialog named after the next version number", async () => {
    const user = setup();
    show({ current_version_no: "2" });
    expect(screen.queryByRole("dialog")).toBeNull();
    const box = await open(user);
    expect(within(box).getByRole("heading", { name: "Add version 3" })).toBeTruthy();
    expect(within(box).getByLabelText("What changed").value).toBe("");
    expect(within(box).getByLabelText("Version date").value).toBe("");
    expect(within(box).getByText("Leave blank for today.")).toBeTruthy();
    expect(within(box).getByTestId("uploader")).toBeTruthy();
  });

  it("needs the change note and at least one file: shadcn FieldError messages, nothing sent", async () => {
    const user = setup();
    show();
    await open(user);
    await submit(user);
    expect(slotOf(await within(versionBox()).findByText("Say what changed in this version."))).toBe("field-error");
    expect(slotOf(within(versionBox()).getByText("Add at least one file."))).toBe("field-error");
    expect(within(versionBox()).getByTestId("uploader").getAttribute("data-invalid")).toBe("true");
    expect(addDocumentVersionAction).not.toHaveBeenCalled();
  });

  it("a note of spaces only is refused, and files alone are not enough", async () => {
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "   ");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    expect(await within(versionBox()).findByText("Say what changed in this version.")).toBeTruthy();
    expect(within(versionBox()).queryByText("Add at least one file.")).toBeNull();
    expect(addDocumentVersionAction).not.toHaveBeenCalled();
  });

  it("the file message goes away as soon as the uploader reports a file", async () => {
    const user = setup();
    show();
    await open(user);
    await submit(user);
    await within(versionBox()).findByText("Add at least one file.");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await waitFor(() => expect(within(versionBox()).queryByText("Add at least one file.")).toBeNull());
  });

  it("sends the trimmed note, the files and a blank date as null; toasts, refreshes and closes", async () => {
    addDocumentVersionAction.mockResolvedValue({ versionNo: 3 });
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "  Renewed for 2027 ");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(addDocumentVersionAction).toHaveBeenCalledTimes(1);
    expect(addDocumentVersionAction).toHaveBeenCalledWith(9, { versionDate: null, changeNote: "Renewed for 2027", fileIds: [201, 202] });
    expect(notifySaved).toHaveBeenCalledWith({ entity: "version", name: `Version 3 of ${NO}`, isEdit: false });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("sends the version date when one is given", async () => {
    addDocumentVersionAction.mockResolvedValue({ versionNo: 3 });
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "Renewed");
    fireEvent.change(within(versionBox()).getByLabelText("Version date"), { target: { value: "2026-06-01" } });
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    await waitFor(() => expect(addDocumentVersionAction).toHaveBeenCalled());
    expect(addDocumentVersionAction).toHaveBeenCalledWith(9, { versionDate: "2026-06-01", changeNote: "Renewed", fileIds: [201, 202] });
  });

  it("the toast names the version number the server issued, not the one the page guessed", async () => {
    addDocumentVersionAction.mockResolvedValue({ versionNo: 5 }); // somebody else added two meanwhile
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "Renewed");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    await waitFor(() => expect(notifySaved).toHaveBeenCalledWith({ entity: "version", name: `Version 5 of ${NO}`, isEdit: false }));
  });

  it("is held while a file is still uploading, and says so", async () => {
    const user = setup();
    show();
    await open(user);
    await user.click(within(versionBox()).getByRole("button", { name: "fake: uploading" }));
    expect(isDisabled(within(versionBox()).getByRole("button", { name: "Waiting for the files..." }))).toBe(true);
    await user.click(within(versionBox()).getByRole("button", { name: "fake: uploads done" }));
    expect(isDisabled(within(versionBox()).getByRole("button", { name: "Add version" }))).toBe(false);
  });

  it("a refusal stays in the dialog with the server's message, and nothing is refreshed", async () => {
    const message = "The version date cannot be in the future.";
    addDocumentVersionAction.mockResolvedValue(actionError(errors.validation(message)));
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "Renewed");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    expect(await within(versionBox()).findByText(message)).toBeTruthy();
    expect(notifyError).toHaveBeenCalledWith("Couldn't add the version", message);
    expect(notifySaved).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(within(versionBox()).getByLabelText("What changed").value).toBe("Renewed"); // nothing typed is lost
  });

  it("while the save is on its way the button reads Saving... and is disabled", async () => {
    let finish;
    addDocumentVersionAction.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "Renewed");
    await user.click(within(versionBox()).getByRole("button", { name: "fake: two files ready" }));
    await submit(user);
    const busy = await within(versionBox()).findByRole("button", { name: "Saving..." });
    expect(isDisabled(busy)).toBe(true);
    expect(isDisabled(within(versionBox()).getByRole("button", { name: "Cancel" }))).toBe(true);
    expect(addDocumentVersionAction).toHaveBeenCalledTimes(1);
    finish({ versionNo: 3 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Cancel closes the dialog, and it starts fresh the next time", async () => {
    const user = setup();
    show();
    await open(user);
    await user.type(within(versionBox()).getByLabelText("What changed"), "half a note");
    await user.click(within(versionBox()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(addDocumentVersionAction).not.toHaveBeenCalled();

    await open(user);
    expect(within(versionBox()).getByLabelText("What changed").value).toBe("");
  });
});
