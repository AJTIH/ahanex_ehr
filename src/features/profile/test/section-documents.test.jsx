// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { actionError } from "@/lib/action-result";
import { errors } from "@/lib/errors";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh }) }));
vi.mock("@/lib/notify", () => ({ notifySaved: vi.fn(), notifyError: vi.fn(), notifyDeleted: vi.fn() }));
vi.mock("@/features/profile/actions/document-actions", () => ({
  addDocumentAction: vi.fn(),
  deactivateDocumentAction: vi.fn(),
  openDocumentAction: vi.fn(),
  setPhotoAction: vi.fn(),
  openPhotoAction: vi.fn(),
}));
// The upload control is tested on its own; here it is a stand-in that "uploads" a file with id 55 when its button is pressed.
vi.mock("@/components/common/file-upload", () => ({
  FileUpload: ({ purpose, onUploaded }) => (
    <button type="button" data-purpose={purpose} onClick={() => onUploaded({ id: 55, name: "scan.pdf" })}>
      Pretend upload ({purpose})
    </button>
  ),
}));
// The viewer is tested on its own: a stand-in that shows what it was given.
vi.mock("@/features/file/components/file-viewer-dialog", () => ({
  FileViewerDialog: ({ open, name, viewOnly }) => (open ? <div data-testid="viewer">{`${name}|${viewOnly ? "view-only" : "downloadable"}`}</div> : null),
}));

const { addDocumentAction, deactivateDocumentAction, openDocumentAction } = await import("@/features/profile/actions/document-actions");
const { notifyError } = await import("@/lib/notify");
const { SectionDocuments } = await import("@/features/profile/components/section-documents");

const doc = (patch = {}) => ({
  id: 9, kind: "CERTIFICATE", title: "BSc certificate", note: "Original seen", isActive: true, createdAt: "2026-11-01T10:00:00.000Z", restricted: false,
  fileName: "bsc.pdf", mimeType: "application/pdf", sizeBytes: 2048, viewOnly: false, ...patch,
});
const restrictedId = (patch = {}) => ({ id: 10, kind: "ID_PROOF", isActive: true, restricted: true, ...patch });
const data = (patch = {}) => ({ canView: true, canAdd: true, canAddIdProof: false, hiddenCount: 0, documents: [doc()], ...patch });

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });
const renderSection = (value = data()) => render(<SectionDocuments personId={7} data={value} viewerName="Anu Admin" />);

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});

describe("SectionDocuments: the list", () => {
  it("shows a document with its title, kind, date and size", () => {
    renderSection();
    expect(screen.getByText("BSc certificate")).toBeTruthy();
    expect(screen.getByText("bsc.pdf")).toBeTruthy();
    expect(screen.getByText("Certificate")).toBeTruthy();
    expect(screen.getByText("2026-11-01")).toBeTruthy();
    expect(screen.getByText("2 KB")).toBeTruthy();
  });

  it("an empty list shows the empty state", () => {
    renderSection(data({ documents: [] }));
    expect(screen.getByText("No documents listed yet.")).toBeTruthy();
  });

  it("Review Focus 1: a restricted ID proof shows a lock and 'Restricted' only: no title, file name, size, date or any action", () => {
    renderSection(data({ documents: [restrictedId()] }));
    expect(screen.getByText("Restricted")).toBeTruthy();
    expect(screen.getByText("ID proof")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /View|Download|Remove/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\.pdf|KB|MB|2026/);
  });

  it("an ID proof with both keys is listed normally and is view-only: View yes, Download no", () => {
    renderSection(data({ canAddIdProof: true, documents: [doc({ id: 10, kind: "ID_PROOF", title: "Aadhaar front", fileName: "aadhaar.pdf", viewOnly: true })] }));
    expect(screen.getByRole("button", { name: "View Aadhaar front" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download Aadhaar front" })).toBeNull();
  });

  it("removed rows are hidden until 'Show removed' is switched on, and have no Remove", async () => {
    const user = setup();
    renderSection(data({ documents: [doc(), doc({ id: 11, title: "Old letter", isActive: false })] }));
    expect(screen.queryByText("Old letter")).toBeNull();
    await user.click(screen.getByRole("switch", { name: /Show removed \(1\)/ }));
    expect(screen.getByText("Old letter")).toBeTruthy();
    expect(screen.getByText("Removed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Old letter" })).toBeNull();
  });
});

describe("SectionDocuments: Review Focus 5, view without the right to add", () => {
  it("shows the table but no Upload and no Remove", () => {
    renderSection(data({ canAdd: false }));
    expect(screen.getByText("BSc certificate")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.getByRole("button", { name: "View BSc certificate" })).toBeTruthy();
  });

  it("without the Document right the documents are not listed, only counted, with a plain message", () => {
    renderSection({ canView: false, canAdd: false, canAddIdProof: false, hiddenCount: 3, documents: [] });
    expect(screen.getByText(/can view this profile but not its documents \(3 on file\)/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
  });
});

describe("SectionDocuments: Upload", () => {
  async function openDialog(user, value) {
    renderSection(value);
    await user.click(screen.getByRole("button", { name: "Upload" }));
    return screen.findByRole("dialog");
  }

  it("requires a kind and a file: FieldError messages, nothing sent", async () => {
    const user = setup();
    const dialog = await openDialog(user);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose what kind of document this is.")).toBeTruthy();
    expect(dialog).toBeTruthy();
    expect(addDocumentAction).not.toHaveBeenCalled();
  });

  // With six or more choices (a "None" entry plus five kinds) the shared Select becomes a searchable box whose choices are buttons, not options.
  async function pickKind(user, name) {
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    const choice = await screen.findByRole("option", { name }, { timeout: 300 }).catch(() => screen.findByRole("button", { name }));
    await user.click(choice);
  }

  it("the file can only be chosen after the kind, and is uploaded under the purpose of that kind (an ID proof: the sensitive purpose)", async () => {
    const user = setup();
    await openDialog(user, data({ canAddIdProof: true }));
    expect(screen.getByText("Choose the kind first, then the file.")).toBeTruthy();
    await pickKind(user, "Certificate");
    expect(screen.getByRole("button", { name: /Pretend upload/ }).getAttribute("data-purpose")).toBe("PROFILE_DOCUMENT");
    await pickKind(user, "ID proof");
    expect(screen.getByRole("button", { name: /Pretend upload/ }).getAttribute("data-purpose")).toBe("PROFILE_ID_DOCUMENT");
  });

  it("ID proof is not offered without both keys", async () => {
    const user = setup();
    await openDialog(user, data({ canAddIdProof: false }));
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
    expect(names).toContain("Certificate");
    expect(names).not.toContain("ID proof");
  });

  it("sends the kind, title and the id of the uploaded file for this person, then closes and refreshes", async () => {
    addDocumentAction.mockResolvedValue({ id: 3 });
    const user = setup();
    await openDialog(user);
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Certificate" }));
    await user.type(screen.getByLabelText("Title"), "MSc certificate");
    await user.click(screen.getByRole("button", { name: /Pretend upload/ }));
    expect(await screen.findByText("scan.pdf")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(addDocumentAction).toHaveBeenCalledWith(7, expect.objectContaining({ kind: "CERTIFICATE", title: "MSc certificate", fileId: 55 })));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("an error from the server (the engine's refusal) is shown in the dialog and in a toast", async () => {
    addDocumentAction.mockResolvedValue(actionError(errors.validation("One of the files is no longer available. Remove it and upload it again.")));
    const user = setup();
    await openDialog(user);
    await user.click(screen.getByRole("combobox", { name: "Kind" }));
    await user.click(await screen.findByRole("option", { name: "Certificate" }));
    await user.click(screen.getByRole("button", { name: /Pretend upload/ }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("One of the files is no longer available. Remove it and upload it again.")).toBeTruthy();
    expect(notifyError).toHaveBeenCalledTimes(1);
  });
});

describe("SectionDocuments: Remove and Open", () => {
  it("Remove asks first; 'Keep it' does nothing, 'Remove' calls the action for this person", async () => {
    deactivateDocumentAction.mockResolvedValue({ id: 9 });
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "Remove BSc certificate" }));
    expect(await screen.findByText("Remove this document?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(deactivateDocumentAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove BSc certificate" }));
    await user.click(await screen.findByRole("button", { name: "Remove", exact: true }));
    await waitFor(() => expect(deactivateDocumentAction).toHaveBeenCalledWith(7, 9));
  });

  it("View asks the server for a one-time link, fetches it and shows the viewer", async () => {
    openDocumentAction.mockResolvedValue({ url: "/api/files/download/tok~1", name: "bsc.pdf", mime: "application/pdf", size: 2048, viewOnly: false, canPrint: false });
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => new Blob(["%PDF"]) }));
    vi.stubGlobal("fetch", fetchMock);
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "View BSc certificate" }));
    await waitFor(() => expect(openDocumentAction).toHaveBeenCalledWith(7, 9, "view"));
    expect(fetchMock).toHaveBeenCalledWith("/api/files/download/tok~1", { cache: "no-store" });
    expect((await screen.findByTestId("viewer")).textContent).toBe("bsc.pdf|downloadable");
    vi.unstubAllGlobals();
  });

  it("a refusal when opening shows a toast and no viewer", async () => {
    openDocumentAction.mockResolvedValue(actionError(errors.forbidden()));
    const user = setup();
    renderSection();
    await user.click(screen.getByRole("button", { name: "View BSc certificate" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("viewer")).toBeNull();
  });

  it("a type the viewer cannot draw (docx) has Download but no View", () => {
    renderSection(data({ documents: [doc({ mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", fileName: "letter.docx", title: "Letter" })] }));
    expect(screen.queryByRole("button", { name: "View Letter" })).toBeNull();
    expect(screen.getByRole("button", { name: "Download Letter" })).toBeTruthy();
  });
});
