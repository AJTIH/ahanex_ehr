import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

const KEY_ENV = {
  FILE_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  FILE_ENCRYPTION_KEY_ID: "k1",
  FILE_TOKEN_SECRET: "t".repeat(40),
};
Object.assign(process.env, KEY_ENV);

// In-memory storage server and a scanner whose verdict each test controls.
const stored = new Map();
const fakeDriver = {
  name: "fake",
  put: vi.fn(async (key, readable) => {
    const parts = [];
    for await (const part of readable) parts.push(part);
    stored.set(key, Buffer.concat(parts));
  }),
  getStream: vi.fn(async (key) => {
    if (!stored.has(key)) throw new Error("no such object");
    return Readable.from([stored.get(key)]);
  }),
  remove: vi.fn(async (key) => void stored.delete(key)),
  health: vi.fn(async () => ({ ok: true })),
};
const fakeScanner = { name: "fake-av", health: vi.fn(), scan: vi.fn() };

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.7" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/storage/storage-driver", () => ({ getStorageDriver: () => fakeDriver }));
vi.mock("@/lib/storage/virus-scanner", () => ({ getScanner: () => fakeScanner }));
vi.mock("@/lib/storage/upload-parser", () => ({ receiveUpload: vi.fn() }));
vi.mock("@/features/document/services/docStepUpService", () => ({ docStepUpService: { consumeFileCode: vi.fn(async () => {}) } }));
vi.mock("@/features/document/services/documentViewService", () => ({
  documentViewService: { record: vi.fn(async () => ({ viewUuid: "uuid-1", lines: ["View uuid-1", "a", "b", "c", "d"] })) },
}));
vi.mock("@/features/document/services/documentAccessService", () => ({
  documentAccessService: { assertFileRight: vi.fn(async () => {}), consumeGrantForFile: vi.fn(async () => {}), effectiveRights: vi.fn(async () => ({ canPrint: false })) },
}));
vi.mock("@/features/file/repositories/fileSettingsRepository", () => ({ listSettings: vi.fn(async () => []), upsertSetting: vi.fn(), deleteSetting: vi.fn() }));
vi.mock("@/features/file/repositories/fileRepository", () => ({
  countActiveFiles: vi.fn(async () => 0),
  insertFile: vi.fn(),
  getFile: vi.fn(),
  listFiles: vi.fn(async () => []),
  markDeleted: vi.fn(),
  listByIdsForUpdate: vi.fn(),
  assignFiles: vi.fn(),
  reclassifyFiles: vi.fn(),
  listPublicByIds: vi.fn(),
}));

const repo = await import("@/features/file/repositories/fileRepository");
const settingsRepo = await import("@/features/file/repositories/fileSettingsRepository");
const { fileSettingsService } = await import("@/features/file/services/fileSettingsService");
const { receiveUpload } = await import("@/lib/storage/upload-parser");
const { auditService } = await import("@/services/auditService");
const { docStepUpService } = await import("@/features/document/services/docStepUpService");
const { documentAccessService } = await import("@/features/document/services/documentAccessService");
const { documentViewService } = await import("@/features/document/services/documentViewService");
const { fileService } = await import("@/features/file/services/fileService");

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chams-fileservice-test-"));
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

const PLAIN = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\nCONFIDENTIAL-SALARY-DATA\n%%EOF\n");
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(60), Buffer.from("This program cannot be run in DOS mode.")]);
const manager = makeActor({ id: 5, permissions: ["FILE.MANAGE"] });
const outsider = makeActor({ id: 6, permissions: ["USER.VIEW"] });

let seq = 0;
async function stageUpload(bytes = PLAIN, name = "salary.pdf") {
  const tempPath = path.join(dir, `staged-${++seq}.part`);
  await fs.writeFile(tempPath, bytes);
  receiveUpload.mockResolvedValue({ tempPath, originalName: name, extension: "pdf", size: bytes.length, fields: {} });
  return tempPath;
}
const exists = (p) => fs.access(p).then(() => true, () => false);
const eventTypes = () => [...auditService.record.mock.calls, ...auditService.recordSafe.mock.calls].map(([e]) => e.eventType);
const upload = (actor = manager, opts = {}) => fileService.upload(actor, new Request("http://x"), { purpose: "STORAGE_CHECK", ...opts });

beforeEach(() => {
  settingsRepo.listSettings.mockResolvedValue([]);
  fileSettingsService.invalidateCache();
  stored.clear();
  fakeScanner.health.mockResolvedValue({ ok: true });
  fakeScanner.scan.mockResolvedValue({ status: "CLEAN", detail: "ok" });
  repo.insertFile.mockResolvedValue(41);
});

describe("fileService.upload", () => {
  it("stores only ciphertext, records metadata + audit in one transaction, and deletes the quarantine copy", async () => {
    const temp = await stageUpload();
    await expect(upload()).resolves.toMatchObject({ id: 41, name: "salary.pdf", mime: "application/pdf" });

    const [[key, bytes]] = [...stored];
    expect(key).toMatch(/^\d{4}\/\d{2}\/[a-f0-9]{32}\.bin$/);
    expect(bytes.includes("CONFIDENTIAL")).toBe(false); // the storage server only ever sees ciphertext
    expect(await exists(temp)).toBe(false);

    const [row, conn] = repo.insertFile.mock.calls[0];
    expect(conn).toBe(TX);
    expect(row).toMatchObject({
      campusId: 1, purpose: "STORAGE_CHECK", storageKey: key, mimeType: "application/pdf", scanStatus: "CLEAN",
      scanner: "fake-av", uploadedBy: 5, sizeBytes: PLAIN.length,
    });
    expect(row.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(row.encKeyWrapped).toMatch(/^k1:/);
    const [entry, auditConn] = auditService.record.mock.calls[0];
    expect(auditConn).toBe(TX);
    expect(entry).toMatchObject({ eventType: "FILE_UPLOADED", entityType: "stored_files", entityId: 41, actorUserId: 5 });
    expect(JSON.stringify(entry)).not.toMatch(/k1:|CONFIDENTIAL/);
  });

  it("needs the purpose's permission and does nothing without it", async () => {
    await expect(upload(outsider)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(receiveUpload).not.toHaveBeenCalled();
    expect(fakeDriver.put).not.toHaveBeenCalled();
  });

  it("refuses an unknown purpose", async () => {
    await expect(upload(manager, { purpose: "NOPE" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("FAILS CLOSED: refuses before reading any byte when the scanner is not active", async () => {
    fakeScanner.health.mockResolvedValue({ ok: false, reason: "Windows Defender antivirus is turned off on this server." });
    await expect(upload()).rejects.toMatchObject({ code: "SCANNER_UNAVAILABLE", status: 503 });
    expect(receiveUpload).not.toHaveBeenCalled();
    expect(eventTypes()).toEqual(["FILE_REJECTED"]);
  });

  it("blocks an infected file: nothing stored, quarantine copy removed, rejection audited", async () => {
    const temp = await stageUpload();
    fakeScanner.scan.mockResolvedValue({ status: "INFECTED", detail: "found" });
    await expect(upload()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/virus scan found a threat/) });
    expect(stored.size).toBe(0);
    expect(repo.insertFile).not.toHaveBeenCalled();
    expect(await exists(temp)).toBe(false);
    expect(eventTypes()).toEqual(["FILE_REJECTED"]);
  });

  it("FAILS CLOSED when the scan itself errors (never treats 'could not scan' as clean)", async () => {
    const temp = await stageUpload();
    fakeScanner.scan.mockResolvedValue({ status: "ERROR", detail: "timed out" });
    await expect(upload()).rejects.toMatchObject({ code: "SCAN_FAILED", status: 503 });
    expect(stored.size).toBe(0);
    expect(repo.insertFile).not.toHaveBeenCalled();
    expect(await exists(temp)).toBe(false);
  });

  it("rejects an .exe renamed to .pdf before scanning or storing it", async () => {
    const temp = await stageUpload(EXE, "invoice.pdf");
    await expect(upload()).rejects.toMatchObject({ message: expect.stringMatching(/do not match a \.pdf/) });
    expect(fakeScanner.scan).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
    expect(await exists(temp)).toBe(false);
  });

  it("removes the stored object and the quarantine copy when the database write fails", async () => {
    const temp = await stageUpload();
    repo.insertFile.mockRejectedValue(new Error("db down"));
    await expect(upload()).rejects.toThrow("db down");
    expect(fakeDriver.remove).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
    expect(await exists(temp)).toBe(false);
  });

  it("removes the quarantine copy when the storage server fails", async () => {
    const temp = await stageUpload();
    fakeDriver.put.mockRejectedValueOnce(new Error("storage server unreachable"));
    await expect(upload()).rejects.toThrow();
    expect(repo.insertFile).not.toHaveBeenCalled();
    expect(await exists(temp)).toBe(false);
  });

  it("a PDF can be stored as view-only (the viewer draws it page by page, so it has no download button)", async () => {
    await stageUpload();
    await expect(upload(manager, { sensitivity: "VIEW_ONLY" })).resolves.toMatchObject({ id: 41 });
    expect(repo.insertFile.mock.calls[0][0]).toMatchObject({ sensitivity: "VIEW_ONLY", mimeType: "application/pdf" });
  });

  it("needs a campus", async () => {
    await expect(upload({ ...manager, activeCampusId: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("access + download", () => {
  const fileRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "STORAGE_CHECK", storage_key: null, original_name: "salary.pdf", mime_type: "application/pdf",
    size_bytes: PLAIN.length, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });

  // A real upload through the service, so the stored row holds real key material for the download tests.
  async function uploadAndRegister(patch = {}) {
    await stageUpload();
    await upload();
    const [row] = repo.insertFile.mock.calls.at(-1);
    repo.getFile.mockResolvedValue(fileRow({ storage_key: row.storageKey, enc_key_wrapped: row.encKeyWrapped, enc_nonce: row.encNonce, ...patch }));
  }

  it("gives a working one-time link, audited, and the download decrypts to the original bytes", async () => {
    await uploadAndRegister();
    auditService.record.mockClear();

    const access = await fileService.requestAccess(manager, 41);
    expect(access).toMatchObject({ name: "salary.pdf", mime: "application/pdf", viewOnly: false });
    expect(access.token).toMatch(/^[\w-]+~[\w-]+$/); // no "." — see download-token.js
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "FILE_ACCESSED", entityId: 41 });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);

    const opened = await fileService.openDownload(manager, access.token);
    const parts = [];
    for await (const part of opened.stream) parts.push(part);
    expect(Buffer.concat(parts).equals(PLAIN)).toBe(true);
    expect(opened.mode).toBe("download");
    expect(eventTypes()).toContain("FILE_DOWNLOADED");

    await expect(fileService.openDownload(manager, access.token)).rejects.toMatchObject({ code: "FORBIDDEN" }); // one-time
  });

  it("another user cannot redeem the link, even with the permission", async () => {
    await uploadAndRegister();
    const { token } = await fileService.requestAccess(manager, 41);
    const other = makeActor({ id: 99, permissions: ["FILE.MANAGE"] });
    await expect(fileService.openDownload(other, token)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the same user in another session cannot redeem the link", async () => {
    await uploadAndRegister();
    const { token } = await fileService.requestAccess(manager, 41);
    await expect(fileService.openDownload({ ...manager, sessionId: 123456 }, token)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("re-checks the permission when the link is redeemed (revoked within the minute)", async () => {
    await uploadAndRegister();
    const { token } = await fileService.requestAccess(manager, 41);
    const revoked = makeActor({ id: manager.id, permissions: [] });
    await expect(fileService.openDownload({ ...revoked, sessionId: manager.sessionId }, token)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("data scope: the permission must be held at the FILE's campus", async () => {
    await uploadAndRegister({ campus_id: 2 });
    await expect(fileService.requestAccess(manager, 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", campusId: 2 }));
  });

  describe("ID proofs (PROFILE_ID_DOCUMENT): two rights plus the switch, and view-only from the upload", () => {
    const idActor = (permissions, sensitiveAccess = true) => makeActor({ id: 8, permissions, sensitiveAccess });
    const BOTH = ["HR.SENSITIVE.VIEW", "HR.PROFILE.DOCUMENT"];

    it("is stored view-only at upload, before it is attached to anyone", async () => {
      await stageUpload();
      await upload(idActor(BOTH), { purpose: "PROFILE_ID_DOCUMENT" });
      expect(repo.insertFile.mock.calls.at(-1)[0]).toMatchObject({ sensitivity: "VIEW_ONLY" });
    });

    it("upload needs the profile Document right and the user's switch (attaching it later needs both sensitive keys)", async () => {
      await stageUpload();
      await expect(upload(idActor(["HR.SENSITIVE.VIEW"]), { purpose: "PROFILE_ID_DOCUMENT" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(upload(idActor(BOTH, false), { purpose: "PROFILE_ID_DOCUMENT" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("opening through the generic route needs the profile Document right too, not only the sensitive right and the switch", async () => {
      repo.getFile.mockResolvedValue(fileRow({ purpose: "PROFILE_ID_DOCUMENT", sensitivity: "VIEW_ONLY" }));
      await expect(fileService.requestAccess(idActor(["HR.SENSITIVE.VIEW"]), 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(fileService.requestAccess(idActor(BOTH, false), 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("a user with both rights and the switch can view it, never download it", async () => {
      repo.getFile.mockResolvedValue(fileRow({ purpose: "PROFILE_ID_DOCUMENT", sensitivity: "VIEW_ONLY" }));
      await expect(fileService.requestAccess(idActor(BOTH), 41, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(fileService.requestAccess(idActor(BOTH), 41, { mode: "view" })).resolves.toMatchObject({ viewOnly: true });
    });
  });

  it("a user without the permission gets nothing", async () => {
    await uploadAndRegister();
    await expect(fileService.requestAccess(outsider, 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each([
    ["missing", null],
    ["deleted", { status: "DELETED" }],
  ])("a %s file is 404", async (_label, patch) => {
    repo.getFile.mockResolvedValue(patch === null ? null : fileRow(patch));
    await expect(fileService.requestAccess(manager, 41)).rejects.toMatchObject({ code: "FILE_NOT_FOUND", status: 404 });
  });

  it("a file that has not passed the scan is never served", async () => {
    repo.getFile.mockResolvedValue(fileRow({ scan_status: "INFECTED" }));
    await expect(fileService.requestAccess(manager, 41)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a view-only PDF can be viewed but not downloaded", async () => {
    repo.getFile.mockResolvedValue(fileRow({ sensitivity: "VIEW_ONLY" }));
    await expect(fileService.requestAccess(manager, 41, { mode: "view" })).resolves.toMatchObject({ viewOnly: true });
    await expect(fileService.requestAccess(manager, 41, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a type the viewer cannot draw is refused for viewing", async () => {
    repo.getFile.mockResolvedValue(fileRow({ mime_type: "application/vnd.ms-excel" }));
    await expect(fileService.requestAccess(manager, 41, { mode: "view" })).rejects.toMatchObject({ message: expect.stringMatching(/cannot be previewed/) });
  });

  it("view-only files can be viewed but never downloaded", async () => {
    repo.getFile.mockResolvedValue(fileRow({ sensitivity: "VIEW_ONLY", mime_type: "image/png" }));
    await expect(fileService.requestAccess(manager, 41, { mode: "download" })).rejects.toMatchObject({ message: expect.stringMatching(/viewed but not downloaded/) });
    await expect(fileService.requestAccess(manager, 41, { mode: "view" })).resolves.toMatchObject({ viewOnly: true });
  });

  it("a storage failure while streaming aborts the response instead of returning a partial file", async () => {
    await uploadAndRegister();
    fakeDriver.getStream.mockImplementationOnce(async () => new Readable({ read() { this.destroy(new Error("connection lost")); } }));
    const { token } = await fileService.requestAccess(manager, 41);
    const opened = await fileService.openDownload(manager, token);
    await expect((async () => { for await (const _ of opened.stream); })()).rejects.toThrow();
  });

  it("tampered ciphertext on the storage server is detected, never served", async () => {
    await uploadAndRegister();
    const [key] = [...stored.keys()];
    const damaged = Buffer.from(stored.get(key));
    damaged[10] ^= 0xff;
    stored.set(key, damaged);
    const { token } = await fileService.requestAccess(manager, 41);
    const opened = await fileService.openDownload(manager, token);
    await expect((async () => { for await (const _ of opened.stream); })()).rejects.toThrow();
  });
});

describe("fileService.remove", () => {
  it("marks the row deleted with an audit row in one transaction, then removes the bytes", async () => {
    repo.getFile.mockResolvedValue({ id: 41, campus_id: 1, purpose: "STORAGE_CHECK", storage_key: "2026/10/" + "a".repeat(32) + ".bin", original_name: "x.pdf", status: "ACTIVE" });
    await fileService.remove(manager, 41);
    expect(repo.markDeleted).toHaveBeenCalledWith(41, 5, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "FILE_DELETED", entityId: 41 });
    expect(fakeDriver.remove).toHaveBeenCalledWith("2026/10/" + "a".repeat(32) + ".bin");
  });

  it("needs the permission", async () => {
    repo.getFile.mockResolvedValue({ id: 41, campus_id: 1, purpose: "STORAGE_CHECK", status: "ACTIVE" });
    await expect(fileService.remove(outsider, 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.markDeleted).not.toHaveBeenCalled();
    expect(fakeDriver.remove).not.toHaveBeenCalled();
  });
});

describe("fileService.overview", () => {
  it("reports health and never throws on a broken configuration", async () => {
    fakeScanner.health.mockResolvedValue({ ok: false, reason: "Windows Defender antivirus is turned off on this server." });
    const result = await fileService.overview(manager, "STORAGE_CHECK");
    expect(result.scanner).toMatchObject({ name: "fake-av", ok: false });
    expect(result.driver).toMatchObject({ name: "fake", ok: true });
    expect(result.encryption).toEqual({ ok: true });
  });

  it("needs the permission", async () => {
    await expect(fileService.overview(outsider, "STORAGE_CHECK")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

// Settings -> File storage: viewing, downloading and deleting can be switched off, and the SERVER enforces it.
describe("switches (View / Download / Delete)", () => {
  const off = (key, purpose = "*") => settingsRepo.listSettings.mockResolvedValue([{ setting_key: key, purpose, setting_value: "0" }]);
  const row = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "STORAGE_CHECK", storage_key: null, original_name: "p.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });

  it.each([
    ["view.enabled", "view", /Viewing files is switched off/],
    ["download.enabled", "download", /Downloading files is switched off/],
  ])("%s off: no link is issued", async (key, mode, message) => {
    repo.getFile.mockResolvedValue(row());
    off(key);
    fileSettingsService.invalidateCache();
    await expect(fileService.requestAccess(manager, 41, { mode })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(message) });
    expect(auditService.record).not.toHaveBeenCalled(); // no ACCESSED row for something that was refused
  });

  it("only the switched-off action is blocked", async () => {
    repo.getFile.mockResolvedValue(row());
    off("download.enabled");
    fileSettingsService.invalidateCache();
    await expect(fileService.requestAccess(manager, 41, { mode: "view" })).resolves.toMatchObject({ name: "p.pdf" });
  });

  it("a link issued BEFORE downloading was switched off stops working", async () => {
    await stageUpload();
    await upload();
    const [inserted] = repo.insertFile.mock.calls.at(-1);
    repo.getFile.mockResolvedValue(row({ storage_key: inserted.storageKey, enc_key_wrapped: inserted.encKeyWrapped, enc_nonce: inserted.encNonce }));
    const { token } = await fileService.requestAccess(manager, 41, { mode: "download" });

    off("download.enabled");
    fileSettingsService.invalidateCache();
    await expect(fileService.openDownload(manager, token)).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/Downloading files is switched off/) });
  });

  it("delete off: nothing is removed", async () => {
    repo.getFile.mockResolvedValue(row({ storage_key: "2026/10/" + "a".repeat(32) + ".bin" }));
    off("delete.enabled");
    fileSettingsService.invalidateCache();
    await expect(fileService.remove(manager, 41)).rejects.toMatchObject({ message: expect.stringMatching(/Deleting files is switched off/) });
    expect(repo.markDeleted).not.toHaveBeenCalled();
    expect(fakeDriver.remove).not.toHaveBeenCalled();
  });

  it("a module's own setting overrides the global one (purpose -> global -> on)", async () => {
    repo.getFile.mockResolvedValue(row());
    settingsRepo.listSettings.mockResolvedValue([
      { setting_key: "download.enabled", purpose: "*", setting_value: "0" },
      { setting_key: "download.enabled", purpose: "STORAGE_CHECK", setting_value: "1" },
    ]);
    fileSettingsService.invalidateCache();
    await expect(fileService.requestAccess(manager, 41, { mode: "download" })).resolves.toMatchObject({ name: "p.pdf" });
  });

  it("the permission check still comes first: a user without access is denied, not told about the switch", async () => {
    repo.getFile.mockResolvedValue(row());
    off("view.enabled");
    fileSettingsService.invalidateCache();
    await expect(fileService.requestAccess(outsider, 41, { mode: "view" })).rejects.toMatchObject({ message: "You do not have permission to do this." });
  });
});

describe("requested sensitivity (the 'View only' tickbox)", () => {
  it("is honoured where the purpose allows it, and stores the file as view-only", async () => {
    await stageUpload();
    await upload(manager, { requestedSensitivity: "VIEW_ONLY" });
    expect(repo.insertFile.mock.calls.at(-1)[0].sensitivity).toBe("VIEW_ONLY");
  });

  it("anything other than VIEW_ONLY is ignored (a client can only ever make a file MORE restricted)", async () => {
    await stageUpload();
    await upload(manager, { requestedSensitivity: "NORMAL" });
    expect(repo.insertFile.mock.calls.at(-1)[0].sensitivity).toBe("NORMAL");
    await stageUpload();
    await upload(manager, { requestedSensitivity: "<script>" });
    expect(repo.insertFile.mock.calls.at(-1)[0].sensitivity).toBe("NORMAL");
  });
});

// A purpose may ask for a stronger right to upload than to open (documents: ADD to upload, VIEW to open).
describe("upload permission of a purpose (uploadPermission, falling back to permission)", () => {
  const docRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "DOCUMENT", storage_key: null, original_name: "deed.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });
  const only = (...permissions) => makeActor({ id: 8, permissions });

  it("DOCUMENT is uploaded with DOC.DOCUMENT.ADD, without the right to view documents", async () => {
    await stageUpload(PLAIN, "deed.pdf");
    await expect(upload(only("DOC.DOCUMENT.ADD"), { purpose: "DOCUMENT" })).resolves.toMatchObject({ id: 41, name: "deed.pdf" });
    expect(repo.insertFile.mock.calls.at(-1)[0]).toMatchObject({ purpose: "DOCUMENT", sensitivity: "NORMAL", sourceModule: "doc", sourceId: null, uploadedBy: 8, campusId: 1 });
  });

  it("the right to VIEW documents (the purpose's own permission) is not enough to upload one", async () => {
    await expect(upload(only("DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.SECURE", "DOC.DOCUMENT.EDIT"), { purpose: "DOCUMENT" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(receiveUpload).not.toHaveBeenCalled();
    expect(fakeDriver.put).not.toHaveBeenCalled();
    expect(repo.insertFile).not.toHaveBeenCalled();
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", summary: "Denied DOC.DOCUMENT.ADD" }));
  });

  it("DOCUMENT_SECURE is uploaded with DOC.DOCUMENT.ADD too; holding the secure right alone does not allow it", async () => {
    await expect(upload(only("DOC.DOCUMENT.SECURE"), { purpose: "DOCUMENT_SECURE" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(receiveUpload).not.toHaveBeenCalled();
    await stageUpload();
    await expect(upload(only("DOC.DOCUMENT.ADD"), { purpose: "DOCUMENT_SECURE" })).resolves.toMatchObject({ id: 41 });
  });

  it("the upload right held at another campus does not count", async () => {
    const elsewhere = makeActor({ id: 8, permissions: [], elsewhere: ["DOC.DOCUMENT.ADD"] });
    await expect(upload(elsewhere, { purpose: "DOCUMENT" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(receiveUpload).not.toHaveBeenCalled();
  });

  it("a purpose without uploadPermission falls back to its permission", async () => {
    await expect(upload(only("DOC.DOCUMENT.ADD", "DOC.DOCUMENT.VIEW"), { purpose: "STORAGE_CHECK" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ summary: "Denied FILE.MANAGE" }));
    expect(receiveUpload).not.toHaveBeenCalled();
    await stageUpload();
    await expect(upload(only("FILE.MANAGE"), { purpose: "STORAGE_CHECK" })).resolves.toMatchObject({ id: 41 });
  });

  it("the uploader of a document cannot ask for view-only: the Doc service decides sensitivity when it claims the file", async () => {
    await stageUpload();
    await upload(only("DOC.DOCUMENT.ADD"), { purpose: "DOCUMENT", requestedSensitivity: "VIEW_ONLY" });
    expect(repo.insertFile.mock.calls.at(-1)[0].sensitivity).toBe("NORMAL");
  });

  it("OPENING a document's file still takes the purpose's own permission: ADD alone opens nothing, VIEW does", async () => {
    repo.getFile.mockResolvedValue(docRow());
    await expect(fileService.requestAccess(only("DOC.DOCUMENT.ADD"), 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(fileService.requestAccess(only("DOC.DOCUMENT.VIEW"), 41, { mode: "view" })).resolves.toMatchObject({ name: "deed.pdf", viewOnly: false });
  });

  it("a secure document's file opens only with DOC.DOCUMENT.SECURE, and only for viewing", async () => {
    repo.getFile.mockResolvedValue(docRow({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" }));
    await expect(fileService.requestAccess(only("DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.ADD", "DOC.DOCUMENT.EDIT"), 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const trusted = only("DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.SECURE");
    await expect(fileService.requestAccess(trusted, 41, { mode: "view" })).resolves.toMatchObject({ viewOnly: true });
    await expect(fileService.requestAccess(trusted, 41, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/viewed but not downloaded/) });
  });
});

// Document step-up security: the one-time-code unlock on the session, and the per-open code for secure files.
describe("document one-time-code gate", () => {
  const docRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "DOCUMENT", storage_key: null, original_name: "deed.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });
  const viewer = (patch = {}) => makeActor({ id: 8, permissions: ["DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.SECURE", "DOC.DOCUMENT.ADD"], ...patch });

  it("refuses a locked session for a document file, before any link is issued", async () => {
    repo.getFile.mockResolvedValue(docRow());
    await expect(fileService.requestAccess(viewer({ docUnlocked: false }), 41, { mode: "view" })).rejects.toMatchObject({ code: "DOC_LOCKED", status: 403 });
  });

  it("refuses a locked session for uploading a document file", async () => {
    await expect(fileService.upload(viewer({ docUnlocked: false }), {}, { purpose: "DOCUMENT" })).rejects.toMatchObject({ code: "DOC_LOCKED" });
  });

  it("does not ask for the document code on files of other modules", async () => {
    repo.getFile.mockResolvedValue(docRow({ purpose: "STORAGE_CHECK" }));
    const admin = makeActor({ id: 3, permissions: ["FILE.MANAGE"], docUnlocked: false });
    await expect(fileService.requestAccess(admin, 41, { mode: "view" })).resolves.toMatchObject({ name: "deed.pdf" });
  });

  it("a secure file consumes its one-time code inside the same transaction as the open", async () => {
    docStepUpService.consumeFileCode.mockClear();
    repo.getFile.mockResolvedValue(docRow({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" }));
    const actor = viewer();
    await fileService.requestAccess(actor, 41, { mode: "view" });
    expect(docStepUpService.consumeFileCode).toHaveBeenCalledWith(actor, 41, TX);
  });

  it("a secure file is NOT opened when its code is missing or already used", async () => {
    repo.getFile.mockResolvedValue(docRow({ purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" }));
    docStepUpService.consumeFileCode.mockRejectedValueOnce(Object.assign(new Error("code"), { code: "DOC_FILE_OTP_REQUIRED", status: 403 }));
    await expect(fileService.requestAccess(viewer(), 41, { mode: "view" })).rejects.toMatchObject({ code: "DOC_FILE_OTP_REQUIRED" });
  });

  it("a normal document needs only the unlock, not a code per file", async () => {
    docStepUpService.consumeFileCode.mockClear();
    repo.getFile.mockResolvedValue(docRow());
    await fileService.requestAccess(viewer(), 41, { mode: "view" });
    expect(docStepUpService.consumeFileCode).not.toHaveBeenCalled();
  });
});

// Per-user document rights (Doc -> Document rights) are checked on top of the role permission.
describe("document user rights on open", () => {
  const docRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "DOCUMENT", storage_key: null, original_name: "deed.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });
  const reader = makeActor({ id: 8, permissions: ["DOC.DOCUMENT.VIEW"] });
  const noRight = (right) => Object.assign(new Error(`no ${right}`), { code: "FORBIDDEN", status: 403 });

  it("asks for the view right to view and the download right to download", async () => {
    documentAccessService.assertFileRight.mockClear();
    repo.getFile.mockResolvedValue(docRow());
    await fileService.requestAccess(reader, 41, { mode: "view" });
    await fileService.requestAccess(reader, 41, { mode: "download" });
    expect(documentAccessService.assertFileRight.mock.calls.map((call) => call[1])).toEqual(["view", "download"]);
  });

  it("refuses the download when the user has no download right, and issues no link", async () => {
    repo.getFile.mockResolvedValue(docRow());
    documentAccessService.assertFileRight.mockRejectedValueOnce(noRight("download"));
    await expect(fileService.requestAccess(reader, 41, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("reports the print right to the viewer (false unless the user holds it)", async () => {
    repo.getFile.mockResolvedValue(docRow());
    documentAccessService.effectiveRights.mockResolvedValueOnce({ canPrint: true });
    await expect(fileService.requestAccess(reader, 41, { mode: "view" })).resolves.toMatchObject({ canPrint: true });
    await expect(fileService.requestAccess(reader, 41, { mode: "view" })).resolves.toMatchObject({ canPrint: false });
  });

  it("does not apply document rights to other modules' files", async () => {
    documentAccessService.assertFileRight.mockClear();
    repo.getFile.mockResolvedValue(docRow({ purpose: "STORAGE_CHECK" }));
    await fileService.requestAccess(makeActor({ id: 3, permissions: ["FILE.MANAGE"] }), 41, { mode: "view" });
    expect(documentAccessService.assertFileRight).not.toHaveBeenCalled();
  });
});

// Every open of a document file is one traceable view: its lines go to the viewer and its UUID into the audit row.
describe("document view watermark on open", () => {
  const docRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "DOCUMENT", storage_key: null, original_name: "deed.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "NORMAL", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });
  const reader = makeActor({ id: 8, permissions: ["DOC.DOCUMENT.VIEW"] });

  it("records the view in the same transaction and returns its lines", async () => {
    documentViewService.record.mockClear();
    repo.getFile.mockResolvedValue(docRow());
    const access = await fileService.requestAccess(reader, 41, { mode: "view" });
    expect(access.watermark).toEqual(["View uuid-1", "a", "b", "c", "d"]);
    expect(documentViewService.record).toHaveBeenCalledWith(reader, expect.objectContaining({ id: 41 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: expect.stringContaining("view uuid-1") }), TX);
  });

  it("other modules' files get no watermark and no view row", async () => {
    documentViewService.record.mockClear();
    repo.getFile.mockResolvedValue(docRow({ purpose: "STORAGE_CHECK" }));
    const access = await fileService.requestAccess(makeActor({ id: 3, permissions: ["FILE.MANAGE"] }), 41, { mode: "view" });
    expect(access.watermark).toBeNull();
    expect(documentViewService.record).not.toHaveBeenCalled();
  });

  it("a refused open writes no view row", async () => {
    documentViewService.record.mockClear();
    repo.getFile.mockResolvedValue(docRow());
    documentAccessService.assertFileRight.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "FORBIDDEN", status: 403 }));
    await expect(fileService.requestAccess(reader, 41, { mode: "view" })).rejects.toMatchObject({ status: 403 });
    expect(documentViewService.record).not.toHaveBeenCalled();
  });
});

// A module has its user upload files first, then attaches them to its record inside its own transaction.
describe("fileService.claim", () => {
  const uploader = makeActor({ id: 5, permissions: ["DOC.DOCUMENT.ADD"] });
  // A file as it is right after the upload: clean, active, purpose DOCUMENT, not attached to anything yet.
  const fresh = (id, patch = {}) => ({ id, campus_id: 1, purpose: "DOCUMENT", scan_status: "CLEAN", source_module: "doc", source_id: null, status: "ACTIVE", uploaded_by: 5, ...patch });
  const TARGET = { fromPurpose: "DOCUMENT", purpose: "DOCUMENT", source: { module: "document_versions", id: 77 } };
  const UNAVAILABLE = "One of the files is no longer available. Remove it and upload it again.";
  const found = (...rows) => repo.listByIdsForUpdate.mockResolvedValue(rows);

  it("locks the rows and gives them their final purpose, sensitivity and source, on the caller's transaction", async () => {
    found(fresh(101), fresh(102));
    await expect(fileService.claim(uploader, TX, [101, 102], TARGET)).resolves.toBeUndefined();
    expect(repo.listByIdsForUpdate).toHaveBeenCalledWith([101, 102], TX);
    expect(repo.assignFiles).toHaveBeenCalledTimes(1);
    expect(repo.assignFiles).toHaveBeenCalledWith([101, 102], { purpose: "DOCUMENT", sensitivity: "NORMAL", sourceModule: "document_versions", sourceId: 77 }, TX);
    expect(repo.listByIdsForUpdate.mock.invocationCallOrder[0]).toBeLessThan(repo.assignFiles.mock.invocationCallOrder[0]);
  });

  it("can move the files to another purpose and make them view-only (a secure document)", async () => {
    found(fresh(101));
    await fileService.claim(uploader, TX, [101], { ...TARGET, purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY" });
    expect(repo.assignFiles).toHaveBeenCalledWith([101], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", sourceModule: "document_versions", sourceId: 77 }, TX);
  });

  it("reads ids sent as text as numbers, whatever order and form the database returns the rows in", async () => {
    found(fresh("102", { uploaded_by: "5", campus_id: "1" }), fresh(101));
    await fileService.claim(uploader, TX, ["101", "102"], TARGET);
    expect(repo.listByIdsForUpdate).toHaveBeenCalledWith([101, 102], TX);
    expect(repo.assignFiles).toHaveBeenCalledWith([101, 102], expect.anything(), TX);
  });

  it.each([
    ["missing", []],
    ["deleted", [fresh(101, { status: "DELETED" })]],
    ["still waiting for the virus scan", [fresh(101, { scan_status: "PENDING" })]],
    ["infected", [fresh(101, { scan_status: "INFECTED" })]],
    ["one whose scan failed", [fresh(101, { scan_status: "ERROR" })]],
    ["of another purpose", [fresh(101, { purpose: "STORAGE_CHECK" })]],
    ["already claimed as a secure document's file", [fresh(101, { purpose: "DOCUMENT_SECURE", source_id: 70 })]],
    ["already attached to a record", [fresh(101, { source_module: "document_versions", source_id: 70 })]],
    ["uploaded by someone else", [fresh(101, { uploaded_by: 6 })]],
    ["of another campus", [fresh(101, { campus_id: 2 })]],
  ])("refuses a file that is %s, and assigns nothing", async (_label, rows) => {
    found(...rows);
    await expect(fileService.claim(uploader, TX, [101], TARGET)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400, message: UNAVAILABLE });
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("one unusable file among good ones refuses the whole set", async () => {
    found(fresh(101), fresh(102, { uploaded_by: 6 }), fresh(103));
    await expect(fileService.claim(uploader, TX, [101, 102, 103], TARGET)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: UNAVAILABLE });
    found(fresh(101), fresh(103)); // 102 does not exist
    await expect(fileService.claim(uploader, TX, [101, 102, 103], TARGET)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: UNAVAILABLE });
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("refuses the same id twice, and an empty list, before reading anything", async () => {
    for (const ids of [[101, 101], [101, "101"], [101, 102, 101], []]) {
      await expect(fileService.claim(uploader, TX, ids, TARGET)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose each file once." });
    }
    expect(repo.listByIdsForUpdate).not.toHaveBeenCalled();
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("another user cannot claim a file by typing its id, even with every document right", async () => {
    found(fresh(101)); // uploaded by user 5
    const other = makeActor({ id: 6, permissions: ["DOC.DOCUMENT.ADD", "DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.EDIT", "DOC.DOCUMENT.SECURE", "FILE.MANAGE"] });
    await expect(fileService.claim(other, TX, [101], TARGET)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: UNAVAILABLE });
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("the campus that counts is the actor's active one", async () => {
    found(fresh(101, { campus_id: 2 }));
    await expect(fileService.claim(makeActor({ id: 5, campusId: 2 }), TX, [101], TARGET)).resolves.toBeUndefined();
    expect(repo.assignFiles).toHaveBeenCalledTimes(1);
  });

  it("needs the caller's transaction: without a connection it throws and touches nothing", async () => {
    for (const conn of [undefined, null]) {
      await expect(fileService.claim(uploader, conn, [101], TARGET)).rejects.toThrow("fileService.claim needs the caller's transaction connection.");
    }
    expect(repo.listByIdsForUpdate).not.toHaveBeenCalled();
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("refuses an unknown target purpose", async () => {
    found(fresh(101));
    await expect(fileService.claim(uploader, TX, [101], { ...TARGET, purpose: "NOPE" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Unknown upload purpose." });
    expect(repo.listByIdsForUpdate).not.toHaveBeenCalled();
    expect(repo.assignFiles).not.toHaveBeenCalled();
  });

  it("a database failure while assigning is thrown to the caller, so its transaction rolls back", async () => {
    found(fresh(101));
    repo.assignFiles.mockRejectedValueOnce(new Error("connection lost"));
    await expect(fileService.claim(uploader, TX, [101], TARGET)).rejects.toThrow("connection lost");
  });
});

describe("fileService.reclassify", () => {
  const AMONG = ["DOCUMENT", "DOCUMENT_SECURE"];

  it("changes purpose and sensitivity on the caller's transaction, limited to the purposes named in `among`", async () => {
    await fileService.reclassify(TX, [101, "102"], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG });
    expect(repo.reclassifyFiles).toHaveBeenCalledTimes(1);
    expect(repo.reclassifyFiles).toHaveBeenCalledWith([101, 102], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: AMONG }, TX);
  });

  it("does nothing for an empty list", async () => {
    await expect(fileService.reclassify(TX, [], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: AMONG })).resolves.toBeUndefined();
    expect(repo.reclassifyFiles).not.toHaveBeenCalled();
  });

  it("needs the caller's transaction", async () => {
    await expect(fileService.reclassify(undefined, [101], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: AMONG })).rejects.toThrow("fileService.reclassify needs the caller's transaction connection.");
    expect(repo.reclassifyFiles).not.toHaveBeenCalled();
  });

  it("refuses an unknown purpose, even for an empty list", async () => {
    await expect(fileService.reclassify(TX, [101], { purpose: "NOPE", sensitivity: "NORMAL", among: AMONG })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(fileService.reclassify(TX, [], { purpose: "NOPE", sensitivity: "NORMAL", among: AMONG })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.reclassifyFiles).not.toHaveBeenCalled();
  });
});

describe("fileService.describe", () => {
  it("returns nothing, and reads nothing, for an empty list", async () => {
    await expect(fileService.describe([])).resolves.toEqual([]);
    expect(repo.listPublicByIds).not.toHaveBeenCalled();
  });

  it("returns the display details with plain numbers", async () => {
    repo.listPublicByIds.mockResolvedValue([
      { id: "101", original_name: "deed.pdf", mime_type: "application/pdf", size_bytes: "2048", sensitivity: "NORMAL" },
      { id: 102, original_name: "plan.png", mime_type: "image/png", size_bytes: 512, sensitivity: "VIEW_ONLY" },
    ]);
    await expect(fileService.describe(["101", 102])).resolves.toEqual([
      { id: 101, original_name: "deed.pdf", mime_type: "application/pdf", size_bytes: 2048, sensitivity: "NORMAL" },
      { id: 102, original_name: "plan.png", mime_type: "image/png", size_bytes: 512, sensitivity: "VIEW_ONLY" },
    ]);
    expect(repo.listPublicByIds).toHaveBeenCalledWith([101, 102]);
  });

  it("NEVER returns the storage key, the key material, the hash or who uploaded it, even if the row carried them", async () => {
    repo.listPublicByIds.mockResolvedValue([
      {
        id: 101, original_name: "deed.pdf", mime_type: "application/pdf", size_bytes: 2048, sensitivity: "NORMAL",
        storage_key: `2026/11/${"a".repeat(32)}.bin`, enc_key_wrapped: "k1:SECRET-WRAPPED-KEY", enc_nonce: "SECRET-NONCE", sha256: "f".repeat(64),
        uploaded_by: 5, campus_id: 1, purpose: "DOCUMENT", source_module: "document_versions", source_id: 77,
      },
    ]);
    const [file] = await fileService.describe([101]);
    expect(Object.keys(file).sort()).toEqual(["id", "mime_type", "original_name", "sensitivity", "size_bytes"]);
    expect(JSON.stringify(file)).not.toMatch(/storage_key|enc_|SECRET|aaaa|sha256|k1:/);
  });

  it("leaves out what the repository does not return (a deleted file)", async () => {
    repo.listPublicByIds.mockResolvedValue([{ id: 102, original_name: "kept.pdf", mime_type: "application/pdf", size_bytes: 1, sensitivity: "NORMAL" }]);
    expect((await fileService.describe([101, 102])).map((f) => f.id)).toEqual([102]);
  });
});

// Employee profile ID proofs: the role right is not enough, the user's own sensitive-data switch is part of the engine's check.
describe("purposes that require the sensitive-data switch (PROFILE_ID_DOCUMENT)", () => {
  const idRow = (patch = {}) => ({
    id: 41, campus_id: 1, purpose: "PROFILE_ID_DOCUMENT", storage_key: null, original_name: "aadhaar.pdf", mime_type: "application/pdf",
    size_bytes: 10, scan_status: "CLEAN", sensitivity: "VIEW_ONLY", status: "ACTIVE", enc_key_wrapped: null, enc_nonce: null, ...patch,
  });
  const holder = (sensitiveAccess) => makeActor({ id: 9, permissions: ["HR.SENSITIVE.VIEW", "HR.PROFILE.DOCUMENT"], sensitiveAccess });

  it("opening: the role right WITHOUT the switch is refused and no link is issued", async () => {
    repo.getFile.mockResolvedValue(idRow());
    await expect(fileService.requestAccess(holder(false), 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(eventTypes()).not.toContain("FILE_ACCESSED");
  });

  it("opening: both keys give a view-only link; download is still refused", async () => {
    repo.getFile.mockResolvedValue(idRow());
    await expect(fileService.requestAccess(holder(true), 41, { mode: "view" })).resolves.toMatchObject({ viewOnly: true });
    await expect(fileService.requestAccess(holder(true), 41, { mode: "download" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the switch alone (no role right) opens nothing", async () => {
    repo.getFile.mockResolvedValue(idRow());
    const switchOnly = makeActor({ id: 9, permissions: ["HR.PROFILE.DOCUMENT"], sensitiveAccess: true });
    await expect(fileService.requestAccess(switchOnly, 41, { mode: "view" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a link issued before the switch was turned off stops working when it is redeemed", async () => {
    repo.getFile.mockResolvedValue(idRow());
    const access = await fileService.requestAccess(holder(true), 41, { mode: "view" });
    await expect(fileService.openDownload(holder(false), access.token)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("uploading an ID proof needs the switch too (the generic upload route calls the engine directly)", async () => {
    await stageUpload(PLAIN, "aadhaar.pdf");
    await expect(fileService.upload(holder(false), new Request("http://x"), { purpose: "PROFILE_ID_DOCUMENT" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fakeDriver.put).not.toHaveBeenCalled();
    await expect(fileService.upload(holder(true), new Request("http://x"), { purpose: "PROFILE_ID_DOCUMENT" })).resolves.toMatchObject({ id: 41 });
  });

  it("ordinary profile purposes do not ask for the switch", async () => {
    repo.getFile.mockResolvedValue(idRow({ purpose: "PROFILE_DOCUMENT", sensitivity: "NORMAL" }));
    const plain = makeActor({ id: 9, permissions: ["HR.PROFILE.DOCUMENT"] });
    await expect(fileService.requestAccess(plain, 41, { mode: "view" })).resolves.toMatchObject({ name: "aadhaar.pdf" });
  });
});
