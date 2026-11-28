import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPerson: vi.fn(), getCurrentTerm: vi.fn(), lockPerson: vi.fn() }));
vi.mock("@/features/profile/repositories/documentRepository", () => ({
  listDocuments: vi.fn(),
  getForUpdate: vi.fn(),
  getDocument: vi.fn(),
  countActiveDocuments: vi.fn(),
  insertDocument: vi.fn(),
  setActive: vi.fn(),
  deactivatePhotos: vi.fn(),
  getCurrentPhoto: vi.fn(),
}));
vi.mock("@/features/file/services/fileService", () => ({ fileService: { claim: vi.fn(), describe: vi.fn(), requestAccess: vi.fn() } }));

const { withTransaction } = await import("@/lib/db/transaction");
const { auditService } = await import("@/services/auditService");
const profileRepo = await import("@/features/profile/repositories/profileRepository");
const docRepo = await import("@/features/profile/repositories/documentRepository");
const { fileService } = await import("@/features/file/services/fileService");
const { profileDocumentService } = await import("@/features/profile/services/profileDocumentService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const DOCUMENT = "HR.PROFILE.DOCUMENT";
const SENSITIVE = "HR.SENSITIVE.VIEW";

const manager = makeActor({ permissions: [VIEW, DOCUMENT] });
const withKeys = makeActor({ permissions: [VIEW, DOCUMENT, SENSITIVE], sensitiveAccess: true });
const secretName = "aadhaar-card-asha-nair.pdf";

const row = (patch = {}) => ({ id: 9, personId: 70, kind: "CERTIFICATE", fileId: 500, title: "BSc certificate", note: "Original seen", isPhoto: false, isActive: true, createdAt: "2026-11-01T10:00:00.000Z", ...patch });
const idRow = (patch = {}) => row({ id: 10, kind: "ID_PROOF", fileId: 501, title: "Aadhaar front", note: "Shown on 2026-11-02", ...patch });
const meta = { 500: { id: 500, original_name: "bsc.pdf", mime_type: "application/pdf", size_bytes: 1000, sensitivity: "NORMAL" }, 501: { id: 501, original_name: secretName, mime_type: "application/pdf", size_bytes: 2048, sensitivity: "VIEW_ONLY" } };
const auditText = () => JSON.stringify([...auditService.record.mock.calls, ...auditService.recordSafe.mock.calls]);

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(docRepo)) fn.mockReset();
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
  docRepo.listDocuments.mockResolvedValue([]);
  docRepo.countActiveDocuments.mockResolvedValue(0);
  docRepo.insertDocument.mockResolvedValue(9);
  docRepo.setActive.mockResolvedValue(1);
  docRepo.getForUpdate.mockResolvedValue(row());
  docRepo.getDocument.mockResolvedValue(row());
  docRepo.getCurrentPhoto.mockResolvedValue(null);
  fileService.claim.mockResolvedValue(undefined);
  fileService.describe.mockImplementation(async (ids) => ids.map((id) => meta[id]).filter(Boolean));
  fileService.requestAccess.mockResolvedValue({ token: "tok~abc", name: "bsc.pdf", mime: "application/pdf", size: 1000, viewOnly: false, canPrint: false, watermark: null });
});

const noWrites = () => {
  expect(fileService.claim).not.toHaveBeenCalled();
  expect(docRepo.insertDocument).not.toHaveBeenCalled();
  expect(docRepo.setActive).not.toHaveBeenCalled();
  expect(docRepo.deactivatePhotos).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({
  name: "profileDocumentService.list (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => profileDocumentService.list(actor, 70),
  untouched: () => expect(docRepo.listDocuments).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "profileDocumentService.add",
  right: DOCUMENT,
  call: (actor) => profileDocumentService.add(actor, 70, { kind: "CERTIFICATE", fileId: 500 }),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "profileDocumentService.deactivate",
  right: DOCUMENT,
  call: (actor) => profileDocumentService.deactivate(actor, 70, 9),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "profileDocumentService.requestAccess",
  right: DOCUMENT,
  call: (actor) => profileDocumentService.requestAccess(actor, 70, 9, { mode: "view" }),
  untouched: () => expect(fileService.requestAccess).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "profileDocumentService.setPhoto",
  right: EDIT,
  call: (actor) => profileDocumentService.setPhoto(actor, 70, { fileId: 600 }),
  untouched: noWrites,
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "profileDocumentService.getPhoto",
  right: VIEW,
  call: (actor) => profileDocumentService.getPhoto(actor, 70),
  untouched: () => expect(docRepo.getCurrentPhoto).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("list", () => {
  it("shows ordinary documents with file metadata from the engine to a user who holds the Document right", async () => {
    docRepo.listDocuments.mockResolvedValue([row()]);
    const result = await profileDocumentService.list(manager, 70);
    expect(result).toMatchObject({ canView: true, canAdd: true, canAddIdProof: false, hiddenCount: 0 });
    expect(result.documents[0]).toMatchObject({ id: 9, kind: "CERTIFICATE", title: "BSc certificate", fileName: "bsc.pdf", sizeBytes: 1000, restricted: false });
    expect(docRepo.listDocuments).toHaveBeenCalledWith(70, { includeInactive: false }, TX);
  });

  it("VIEW without the Document right: nothing is listed, the documents are only counted", async () => {
    docRepo.listDocuments.mockResolvedValue([row(), idRow()]);
    const viewer = makeActor({ permissions: [VIEW] });
    const result = await profileDocumentService.list(viewer, 70);
    expect(result).toEqual({ canView: false, canAdd: false, canAddIdProof: false, hiddenCount: 2, documents: [] });
    expect(fileService.describe).not.toHaveBeenCalled();
  });

  describe("Review Focus 1: an ID proof without BOTH keys is a bare 'Restricted' row", () => {
    const keyCombinations = [
      ["the role right without the switch", makeActor({ permissions: [VIEW, DOCUMENT, SENSITIVE], sensitiveAccess: false })],
      ["the switch without the role right", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true })],
      ["the role right for another organization only", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true, scoped: { [SENSITIVE]: { organizationIds: [9] } } })],
      ["neither key", makeActor({ permissions: [VIEW, DOCUMENT] })],
    ];
    it.each(keyCombinations)("%s", async (_name, actor) => {
      docRepo.listDocuments.mockResolvedValue([idRow(), row()]);
      const result = await profileDocumentService.list(actor, 70);
      const id = result.documents.find((d) => d.kind === "ID_PROOF");
      expect(id).toEqual({ id: 10, kind: "ID_PROOF", isActive: true, restricted: true });
      expect(JSON.stringify(result)).not.toContain(secretName);
      expect(JSON.stringify(result)).not.toContain("Aadhaar front");
      expect(JSON.stringify(result)).not.toContain("2048");
      expect(fileService.describe).toHaveBeenCalledWith([500]); // the engine is not even asked about the ID proof's file
      expect(result.canAddIdProof).toBe(false);
    });

    it("both keys: the ID proof is listed with its metadata and may be added", async () => {
      docRepo.listDocuments.mockResolvedValue([idRow()]);
      const result = await profileDocumentService.list(withKeys, 70);
      expect(result.canAddIdProof).toBe(true);
      expect(result.documents[0]).toMatchObject({ kind: "ID_PROOF", restricted: false, title: "Aadhaar front", fileName: secretName, viewOnly: true });
    });

    it("the list check writes no audit row (a page view must not write a 'denied' row for every user without the switch)", async () => {
      docRepo.listDocuments.mockResolvedValue([idRow()]);
      await profileDocumentService.list(manager, 70);
      expect(auditService.record).not.toHaveBeenCalled();
      expect(auditService.recordSafe).not.toHaveBeenCalled();
    });
  });
});

describe("add", () => {
  it("claims the file for THIS person under the right purpose, inserts the row and audits the kind and ids only", async () => {
    const result = await profileDocumentService.add(manager, 70, { kind: "CERTIFICATE", title: "BSc certificate", note: "Original seen", fileId: 500 });
    expect(result).toEqual({ id: 9 });
    expect(fileService.claim).toHaveBeenCalledWith(manager, TX, [500], { fromPurpose: "PROFILE_DOCUMENT", purpose: "PROFILE_DOCUMENT", sensitivity: "NORMAL", source: { module: "PERSON", id: 70 } });
    expect(docRepo.insertDocument).toHaveBeenCalledWith(70, { kind: "CERTIFICATE", fileId: 500, title: "BSc certificate", note: "Original seen" }, 10, TX);
    expect(profileRepo.lockPerson.mock.invocationCallOrder[0]).toBeLessThan(docRepo.countActiveDocuments.mock.invocationCallOrder[0]);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const entry = auditService.record.mock.calls[0][0];
    expect(entry).toMatchObject({ eventType: "CREATE", entityType: "person_documents", entityId: 9, newValues: { personId: 70, kind: "CERTIFICATE" } });
    expect(auditText()).not.toContain("BSc certificate");
    expect(auditText()).not.toContain("Original seen");
  });

  it("an ID proof is the sensitive, view-only purpose and needs both keys", async () => {
    await profileDocumentService.add(withKeys, 70, { kind: "ID_PROOF", fileId: 501 });
    expect(fileService.claim).toHaveBeenCalledWith(withKeys, TX, [501], { fromPurpose: "PROFILE_ID_DOCUMENT", purpose: "PROFILE_ID_DOCUMENT", sensitivity: "VIEW_ONLY", source: { module: "PERSON", id: 70 } });
  });

  it.each([
    ["no switch", makeActor({ permissions: [VIEW, DOCUMENT, SENSITIVE], sensitiveAccess: false })],
    ["no role right", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true })],
    ["the role right for another organization", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true, scoped: { [SENSITIVE]: { organizationIds: [9] } } })],
  ])("an ID proof is refused with %s: nothing is claimed or written", async (_name, actor) => {
    await expect(profileDocumentService.add(actor, 70, { kind: "ID_PROOF", fileId: 501 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    noWrites();
  });

  it("a missing switch is audited as a denial (like every other sensitive gate), a scope miss is simply refused", async () => {
    await expect(profileDocumentService.add(makeActor({ permissions: [VIEW, DOCUMENT, SENSITIVE] }), 70, { kind: "ID_PROOF", fileId: 501 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED" }));
  });

  describe("Review Focus 2 and 3: the engine decides which file may be claimed, and a refusal leaves no row", () => {
    it.each([
      "One of the files is no longer available. Remove it and upload it again.",
      "The file was blocked because the virus scan found a threat.",
    ])("claim refused (%s): no row, no audit", async (message) => {
      fileService.claim.mockRejectedValue(Object.assign(new Error(message), { code: "VALIDATION_ERROR", status: 400 }));
      await expect(profileDocumentService.add(manager, 70, { kind: "CERTIFICATE", fileId: 500 })).rejects.toMatchObject({ message });
      expect(docRepo.insertDocument).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it("the same file cannot be attached twice: the unique key on file_id is the backstop, mapped to a plain conflict (no audit row)", async () => {
      docRepo.insertDocument.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
      await expect(profileDocumentService.add(manager, 70, { kind: "CERTIFICATE", fileId: 500 })).rejects.toMatchObject({ code: "CONFLICT", message: "This file is already attached to a profile." });
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it("a file id that is not a number never reaches the engine", async () => {
      await expect(profileDocumentService.add(manager, 70, { kind: "CERTIFICATE", fileId: "../../etc" })).rejects.toMatchObject({ name: "ZodError" });
      expect(withTransaction).not.toHaveBeenCalled();
    });
  });

  it("the 51st active document is refused before anything is claimed", async () => {
    docRepo.countActiveDocuments.mockResolvedValue(50);
    await expect(profileDocumentService.add(manager, 70, { kind: "CERTIFICATE", fileId: 500 })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringContaining("at most 50") });
    noWrites();
  });

  it("an unknown kind is refused before any transaction", async () => {
    await expect(profileDocumentService.add(manager, 70, { kind: "PHOTO", fileId: 500 })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("deactivate", () => {
  it("hides the row and audits only 'isActive' with the kind", async () => {
    expect(await profileDocumentService.deactivate(manager, 70, 9)).toEqual({ id: 9 });
    expect(docRepo.getForUpdate).toHaveBeenCalledWith(70, 9, TX);
    expect(docRepo.setActive).toHaveBeenCalledWith(70, 9, false, 10, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ entityType: "person_documents", entityId: 9, newValues: { personId: 70, kind: "CERTIFICATE", changed: ["isActive"] } });
    expect(auditText()).not.toContain("BSc certificate");
  });

  it("Review Focus 2: a document of ANOTHER person (forged id) is not found and nothing is written", async () => {
    docRepo.getForUpdate.mockResolvedValue(null);
    await expect(profileDocumentService.deactivate(manager, 70, 4444)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(docRepo.getForUpdate).toHaveBeenCalledWith(70, 4444, TX);
    noWrites();
  });

  it("the photo cannot be removed through this call", async () => {
    docRepo.getForUpdate.mockResolvedValue(row({ isPhoto: true }));
    await expect(profileDocumentService.deactivate(manager, 70, 9)).rejects.toMatchObject({ code: "NOT_FOUND" });
    noWrites();
  });

  it("removing an ID proof needs both keys", async () => {
    docRepo.getForUpdate.mockResolvedValue(idRow());
    await expect(profileDocumentService.deactivate(manager, 70, 10)).rejects.toMatchObject({ code: "FORBIDDEN" });
    noWrites();
    await expect(profileDocumentService.deactivate(withKeys, 70, 10)).resolves.toEqual({ id: 10 });
    expect(docRepo.setActive).toHaveBeenCalledTimes(1);
  });

  it("removing an already removed document changes nothing", async () => {
    docRepo.getForUpdate.mockResolvedValue(row({ isActive: false }));
    await profileDocumentService.deactivate(manager, 70, 9);
    noWrites();
  });

  it("a malformed id is refused before any transaction", async () => {
    await expect(profileDocumentService.deactivate(manager, 70, "5abc")).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("requestAccess", () => {
  it("asks the engine for a one-time link for THIS person's document and returns the viewer shape", async () => {
    const access = await profileDocumentService.requestAccess(manager, 70, 9, { mode: "view" });
    expect(docRepo.getDocument).toHaveBeenCalledWith(70, 9, TX);
    expect(fileService.requestAccess).toHaveBeenCalledWith(manager, 500, { mode: "view" });
    expect(access).toEqual({ url: "/api/files/download/tok~abc", name: "bsc.pdf", mime: "application/pdf", size: 1000, viewOnly: false, canPrint: false, watermark: null, expiresInSeconds: 60 });
  });

  it("Review Focus 2: a document id of another person is not found and the engine is never asked", async () => {
    docRepo.getDocument.mockResolvedValue(null);
    await expect(profileDocumentService.requestAccess(manager, 70, 4444, { mode: "view" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fileService.requestAccess).not.toHaveBeenCalled();
  });

  it.each([
    ["no switch", makeActor({ permissions: [VIEW, DOCUMENT, SENSITIVE], sensitiveAccess: false })],
    ["no role right", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true })],
    ["the role right for another organization", makeActor({ permissions: [VIEW, DOCUMENT], sensitiveAccess: true, scoped: { [SENSITIVE]: { organizationIds: [9] } } })],
  ])("Review Focus 1: an ID proof is refused with %s, even for a user who holds the Document right", async (_name, actor) => {
    docRepo.getDocument.mockResolvedValue(idRow());
    await expect(profileDocumentService.requestAccess(actor, 70, 10, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fileService.requestAccess).not.toHaveBeenCalled();
  });

  it("both keys: an ID proof opens through the engine (which keeps it view-only)", async () => {
    docRepo.getDocument.mockResolvedValue(idRow());
    fileService.requestAccess.mockResolvedValue({ token: "t~1", name: secretName, mime: "application/pdf", size: 2048, viewOnly: true, canPrint: false, watermark: null });
    const access = await profileDocumentService.requestAccess(withKeys, 70, 10, { mode: "view" });
    expect(fileService.requestAccess).toHaveBeenCalledWith(withKeys, 501, { mode: "view" });
    expect(access.viewOnly).toBe(true);
  });

  it("an engine refusal (a file that cannot be downloaded, a scoped user the engine does not know) propagates, nothing partial", async () => {
    fileService.requestAccess.mockRejectedValue(Object.assign(new Error("This file can be viewed but not downloaded."), { code: "FORBIDDEN", status: 403 }));
    await expect(profileDocumentService.requestAccess(manager, 70, 9, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the mode must be view or download", async () => {
    await expect(profileDocumentService.requestAccess(manager, 70, 9, { mode: "delete" })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("photo", () => {
  const editor = makeActor({ permissions: [EDIT] });

  it("Review Focus 4: a new photo is claimed as PROFILE_PHOTO, the old photo is made inactive BEFORE the new row is inserted, in one transaction", async () => {
    docRepo.insertDocument.mockResolvedValue(77);
    expect(await profileDocumentService.setPhoto(editor, 70, { fileId: 600 })).toEqual({ id: 77 });
    expect(fileService.claim).toHaveBeenCalledWith(editor, TX, [600], { fromPurpose: "PROFILE_PHOTO", purpose: "PROFILE_PHOTO", sensitivity: "NORMAL", source: { module: "PERSON", id: 70 } });
    expect(docRepo.deactivatePhotos).toHaveBeenCalledWith(70, 10, TX);
    expect(docRepo.insertDocument).toHaveBeenCalledWith(70, { kind: "OTHER", fileId: 600, isPhoto: true }, 10, TX);
    expect(docRepo.deactivatePhotos.mock.invocationCallOrder[0]).toBeLessThan(docRepo.insertDocument.mock.invocationCallOrder[0]);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "CREATE", entityType: "person_documents", entityId: 77, newValues: { personId: 70, photo: true } });
  });

  it("a refused file (not an image, infected, over-size, not this user's upload) leaves the old photo alone", async () => {
    fileService.claim.mockRejectedValue(Object.assign(new Error("One of the files is no longer available. Remove it and upload it again."), { code: "VALIDATION_ERROR", status: 400 }));
    await expect(profileDocumentService.setPhoto(editor, 70, { fileId: 600 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(docRepo.deactivatePhotos).not.toHaveBeenCalled();
    expect(docRepo.insertDocument).not.toHaveBeenCalled();
  });

  it("hiddenCount counts only active documents, not removed ones", async () => {
    docRepo.listDocuments.mockResolvedValue([row(), row({ id: 10, isActive: false }), idRow()]);
    const result = await profileDocumentService.list(makeActor({ permissions: [VIEW] }), 70);
    expect(result.hiddenCount).toBe(2);
  });

  it("a Document right held only for part of the campus lists nothing: the file engine would refuse it", async () => {
    docRepo.listDocuments.mockResolvedValue([row()]);
    const scopedViewer = makeActor({ permissions: [VIEW], scoped: { [DOCUMENT]: { organizationIds: [3] } } });
    const result = await profileDocumentService.list(scopedViewer, 70);
    expect(result).toMatchObject({ canView: false, canAdd: false, canAddIdProof: false });
    expect(fileService.describe).not.toHaveBeenCalled();
  });

  it("a View right held only for part of the campus gets no photo and no engine call (no denial audit on every load)", async () => {
    docRepo.getCurrentPhoto.mockResolvedValue(row({ id: 77, isPhoto: true, fileId: 600 }));
    const scopedViewer = makeActor({ permissions: [], scoped: { [VIEW]: { organizationIds: [3] } } });
    expect(await profileDocumentService.getPhoto(scopedViewer, 70)).toBeNull();
    await expect(profileDocumentService.requestPhotoAccess(scopedViewer, 70)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fileService.requestAccess).not.toHaveBeenCalled();
  });

  it("the Document right is not the photo right: Edit is needed", async () => {
    await expect(profileDocumentService.setPhoto(manager, 70, { fileId: 600 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    noWrites();
  });

  it("getPhoto returns the current photo's document id, or null", async () => {
    expect(await profileDocumentService.getPhoto(manager, 70)).toBeNull();
    docRepo.getCurrentPhoto.mockResolvedValue(row({ id: 77, isPhoto: true, fileId: 600 }));
    expect(await profileDocumentService.getPhoto(manager, 70)).toEqual({ documentId: 77 });
  });

  it("requestPhotoAccess asks the engine for a view link for the current photo; no photo is not found", async () => {
    await expect(profileDocumentService.requestPhotoAccess(manager, 70)).rejects.toMatchObject({ code: "NOT_FOUND" });
    docRepo.getCurrentPhoto.mockResolvedValue(row({ id: 77, isPhoto: true, fileId: 600 }));
    await profileDocumentService.requestPhotoAccess(manager, 70);
    expect(fileService.requestAccess).toHaveBeenCalledWith(manager, 600, { mode: "view" });
  });
});
