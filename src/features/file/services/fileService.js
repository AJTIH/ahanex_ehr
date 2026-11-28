import "server-only";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { PassThrough, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { requirePermission } from "@/lib/auth/authorization";
import { requireDocUnlocked } from "@/lib/auth/doc-gate";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { consumeDownloadToken, issueDownloadToken } from "@/lib/storage/download-token";
import { createDecryptor, createEncryptor, loadKeyring } from "@/lib/storage/file-crypto";
import { newStorageKey } from "@/lib/storage/storage-keys";
import { verifyFileType } from "@/lib/storage/type-detect";
import { receiveUpload } from "@/lib/storage/upload-parser";
import { getScanner } from "@/lib/storage/virus-scanner";
import { auditService } from "@/services/auditService";
import {
  DEFAULT_MAX_UPLOAD_MB,
  FILE_AUDIT,
  FILE_PURPOSES,
  FILE_STATUS,
  SCAN_STATUS,
  SENSITIVITY,
} from "@/features/file/constants/file-constants";
import * as fileRepository from "@/features/file/repositories/fileRepository";
import { fileSettingsService } from "@/features/file/services/fileSettingsService";
import { docStepUpService } from "@/features/document/services/docStepUpService";
import { documentAccessService } from "@/features/document/services/documentAccessService";
import { documentViewService } from "@/features/document/services/documentViewService";

// The shared file engine (CLAUDE.md rule 2): one owner for stored files. A module registers a PURPOSE (its own
// permission, size limit and allowed types) and calls this service; it never touches storage or stored_files itself.
//
//   upload   permission -> scanner ready -> stream to quarantine -> verify real type -> VIRUS SCAN -> encrypt ->
//            storage server -> stored_files row + audit row in one transaction. Fails closed at every step.
//   access   permission (at the FILE's campus) -> audit -> a 60-second one-time token. No stable URL ever exists.
//   download token -> permission re-checked -> decrypt while streaming -> audit.

// Types the viewer can show: images, and PDFs (drawn page by page by the viewer, so they carry no browser download button).
const PREVIEWABLE = /^(image\/|application\/pdf$)/;

// The administrator can switch viewing, downloading and deleting off (Settings -> File storage), globally or per module.
// Checked on the server every time — hiding a button is never the control.
const SWITCHED_OFF = { view: "Viewing files is switched off in File storage settings.", download: "Downloading files is switched off in File storage settings.", delete: "Deleting files is switched off in File storage settings." };
const assertActionOn = (purpose, action) => fileSettingsService.assertAllowed(purpose, action, SWITCHED_OFF[action]);

const notFound = () => new AppError("File not found.", { code: "FILE_NOT_FOUND", status: 404 });
const unavailable = (message, code) => new AppError(message, { code, status: 503 });

function purposeOf(name) {
  const purpose = FILE_PURPOSES[name];
  if (!purpose) throw errors.validation("Unknown upload purpose.");
  return purpose;
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  const record = { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "stored_files", ...entry };
  if (conn) await auditService.record(record, conn);
  else await auditService.recordSafe(record); // rejections happen outside any business transaction
}

// Passes bytes through unchanged while hashing them, so the digest is of the PLAINTEXT before encryption.
function hashingStream() {
  const hash = createHash("sha256");
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  return { stream, digest: () => hash.digest("hex") };
}

// Document files also need the user's own view / download right (Doc -> Document rights), on top of the role permission.
async function assertDocumentRight(actor, purposeName, mode) {
  if (purposeOf(purposeName).docGate) await documentAccessService.assertFileRight(actor, mode === "view" ? "view" : "download");
}

// A purpose can require the user's own "Allow sensitive-data access" switch on top of its role right (ID proofs). The generic
// routes (/api/files/upload, /api/files/[id]/access) call this service directly, so the rule lives here, not in one module.
function assertSensitiveSwitch(actor, purpose) {
  if (purpose.requiresSensitiveAccess && !actor.sensitiveAccess) throw errors.forbidden();
}

async function loadAuthorizedFile(actor, id) {
  const file = await fileRepository.getFile(Number(id));
  if (!file || file.status !== FILE_STATUS.ACTIVE) throw notFound();
  // Data scope: the permission must be held at the campus the file belongs to, not just the actor's active campus.
  await requirePermission(actor, purposeOf(file.purpose).permission, file.campus_id);
  if (purposeOf(file.purpose).alsoRequires) await requirePermission(actor, purposeOf(file.purpose).alsoRequires, file.campus_id); // a second key
  assertSensitiveSwitch(actor, purposeOf(file.purpose));
  if (purposeOf(file.purpose).docGate) requireDocUnlocked(actor); // Document files need the one-time-code unlock too
  return file;
}

export const fileService = {
  // `request` is the incoming multipart Request. Returns the stored file's public details.
  async upload(actor, request, { purpose: purposeName, source = {}, sensitivity: moduleSensitivity = SENSITIVITY.NORMAL, requestedSensitivity } = {}) {
    const purpose = purposeOf(purposeName);
    // What the uploader asked for counts only where the purpose allows it, and only to make the file MORE restricted.
    let sensitivity = purpose.clientMaySetSensitivity && requestedSensitivity === SENSITIVITY.VIEW_ONLY ? SENSITIVITY.VIEW_ONLY : moduleSensitivity;
    if (purpose.forceViewOnly) sensitivity = SENSITIVITY.VIEW_ONLY; // e.g. ID proofs: never downloadable, even before they are attached
    // A purpose may ask for a stronger right to upload than to open (documents: ADD to upload, VIEW to open).
    await requirePermission(actor, purpose.uploadPermission ?? purpose.permission);
    if (purpose.alsoRequires) await requirePermission(actor, purpose.alsoRequires);
    assertSensitiveSwitch(actor, purpose);
    if (purpose.docGate) requireDocUnlocked(actor);
    if (actor.activeCampusId == null) throw errors.forbidden("You are not assigned to a campus.");
    if (!Object.values(SENSITIVITY).includes(sensitivity)) throw errors.validation("Unknown sensitivity.");

    // Refuse before reading a single byte if the safety net is down — never "upload now, scan later".
    const scanner = getScanner();
    const scannerState = await scanner.health();
    if (!scannerState.ok) {
      await audit(actor, null, { eventType: FILE_AUDIT.REJECTED, summary: `Upload refused: ${scannerState.reason}` });
      throw unavailable("Uploads are unavailable right now because the virus scanner is not active. Contact IT.", "SCANNER_UNAVAILABLE");
    }
    const driver = await fileSettingsService.getDriver(); // location comes from Settings -> File storage (.env is the fallback)
    const keyring = loadKeyring(); // fails early, before a large upload, when the encryption key is missing

    const maxMb = Math.min(purpose.maxMb ?? DEFAULT_MAX_UPLOAD_MB, Number(process.env.MAX_UPLOAD_MB) || DEFAULT_MAX_UPLOAD_MB);
    const received = await receiveUpload(request, { maxBytes: maxMb * 1024 * 1024, allowedExtensions: purpose.extensions });

    let storageKey = null;
    try {
      const type = await verifyFileType(received.tempPath, received.extension, purpose.extensions);
      if (!type) {
        await audit(actor, null, { eventType: FILE_AUDIT.REJECTED, summary: `Upload rejected: contents do not match .${received.extension}` });
        throw errors.validation(`This file's contents do not match a .${received.extension} file.`);
      }

      const scan = await scanner.scan(received.tempPath);
      if (scan.status !== SCAN_STATUS.CLEAN) {
        const infected = scan.status === SCAN_STATUS.INFECTED;
        await audit(actor, null, {
          eventType: FILE_AUDIT.REJECTED,
          summary: infected ? `Upload blocked: virus found in "${received.originalName}"` : `Upload refused: scan did not complete (${scan.detail})`,
        });
        throw infected
          ? errors.validation("The file was blocked because the virus scan found a threat.")
          : unavailable("The file could not be scanned, so it was not accepted. Try again or contact IT.", "SCAN_FAILED");
      }

      const hasher = hashingStream();
      const encryptor = createEncryptor(keyring);
      const sealed = new PassThrough();
      storageKey = newStorageKey();
      await Promise.all([
        pipeline(createReadStream(received.tempPath), hasher.stream, encryptor.stream, sealed),
        driver.put(storageKey, sealed),
      ]);

      const id = await withTransaction(async (conn) => {
        const newId = await fileRepository.insertFile(
          {
            campusId: actor.activeCampusId,
            purpose: purposeName,
            storageKey,
            originalName: received.originalName,
            mimeType: type.mime,
            sizeBytes: received.size,
            sha256: hasher.digest(),
            encKeyWrapped: encryptor.wrappedKey,
            encNonce: encryptor.nonce,
            scanStatus: SCAN_STATUS.CLEAN,
            scanner: scanner.name,
            sensitivity,
            sourceModule: source.module ?? purpose.sourceModule ?? null,
            sourceId: source.id ?? null,
            uploadedBy: actor.id,
          },
          conn,
        );
        await audit(actor, conn, {
          eventType: FILE_AUDIT.UPLOADED,
          entityId: newId,
          summary: `File "${received.originalName}" uploaded (${type.extension}, ${received.size} bytes, scanned by ${scanner.name})`,
          newValues: { purpose: purposeName, size: received.size, sensitivity, scanner: scanner.name },
        });
        return newId;
      });
      return { id, name: received.originalName, size: received.size, mime: type.mime };
    } catch (error) {
      if (storageKey) await driver.remove(storageKey).catch((cleanupError) => logger.error("Stored file cleanup failed", { error: cleanupError }));
      throw error;
    } finally {
      await fs.rm(received.tempPath, { force: true }); // the unencrypted quarantine copy never outlives the request
    }
  },

  // Step 1 of a download: authorize, audit, hand out a token that works once, for 60 seconds, for this session only.
  async requestAccess(actor, id, { mode = "download" } = {}) {
    const file = await loadAuthorizedFile(actor, id);
    if (file.scan_status !== SCAN_STATUS.CLEAN) throw errors.conflict("This file has not passed the virus scan.");
    const viewOnly = file.sensitivity === SENSITIVITY.VIEW_ONLY;
    if (viewOnly && mode !== "view") throw errors.forbidden("This file can be viewed but not downloaded.");
    if (mode === "view" && !PREVIEWABLE.test(file.mime_type)) throw errors.forbidden("This file cannot be previewed.");
    await assertActionOn(file.purpose, mode);
    await assertDocumentRight(actor, file.purpose, mode);

    let watermark = null;
    await withTransaction(async (conn) => {
      // A secure document's file needs a fresh one-time code for THIS file, used up by this very open.
      if (purposeOf(file.purpose).fileOtp) {
        await documentAccessService.consumeGrantForFile(actor, file.id, conn);
        await docStepUpService.consumeFileCode(actor, file.id, conn);
      }
      // Document files: one traceable view (UUID, who, when, IP, location, device) whose lines are printed on the page.
      const view = purposeOf(file.purpose).docGate ? await documentViewService.record(actor, file, conn) : null;
      watermark = view?.lines ?? null;
      await audit(actor, conn, {
        eventType: FILE_AUDIT.ACCESSED,
        entityId: file.id,
        summary: `File "${file.original_name}" ${mode === "view" ? "opened for viewing" : "prepared for download"}${view ? ` (view ${view.viewUuid})` : ""}`,
      });
    });
    return {
      token: issueDownloadToken({ fileId: file.id, userId: actor.id, sessionId: actor.sessionId, mode }),
      name: file.original_name,
      mime: file.mime_type,
      size: Number(file.size_bytes),
      viewOnly,
      watermark, // lines for the viewer to print on every page; null for other modules' files
      // Printing is a separate right; the viewer keeps printing blocked unless this is true.
      canPrint: purposeOf(file.purpose).docGate ? (await documentAccessService.effectiveRights(actor)).canPrint : false,
    };
  },

  // Step 2: the token is redeemed. The permission is checked AGAIN (it may have been revoked in the last minute).
  // Returns { stream, name, mime, size, mode, viewOnly } — the stream is decrypted as it is read.
  async openDownload(actor, token) {
    const { fileId, mode } = consumeDownloadToken(token, { userId: actor.id, sessionId: actor.sessionId });
    const file = await loadAuthorizedFile(actor, fileId);
    await assertActionOn(file.purpose, mode); // a link issued before the switch was turned off must stop working too
    await assertDocumentRight(actor, file.purpose, mode); // ...and one issued before the user's right was taken away
    const source = await (await fileSettingsService.getDriver()).getStream(file.storage_key);
    const decryptor = createDecryptor({ wrappedKey: file.enc_key_wrapped, nonce: file.enc_nonce }, loadKeyring());
    const stream = source.pipe(decryptor);
    source.on("error", (error) => stream.destroy(error)); // a failure on the storage side aborts the response

    await audit(actor, null, { eventType: FILE_AUDIT.DOWNLOADED, entityId: file.id, summary: `File "${file.original_name}" ${mode === "view" ? "viewed" : "downloaded"}` });
    return {
      stream,
      name: file.original_name,
      mime: file.mime_type,
      size: Number(file.size_bytes),
      mode,
      viewOnly: file.sensitivity === SENSITIVITY.VIEW_ONLY,
    };
  },

  // A module attaches files it had its user upload to one of its records, inside ITS transaction (`conn`): the files
  // get their final purpose, sensitivity and source. Only files this same user uploaded, still unattached, clean and of
  // the expected purpose can be claimed, so a file id typed by hand cannot pull in somebody else's file.
  async claim(actor, conn, ids, { fromPurpose, purpose: purposeName, sensitivity = SENSITIVITY.NORMAL, source }) {
    if (!conn) throw new Error("fileService.claim needs the caller's transaction connection.");
    purposeOf(purposeName);
    const wanted = [...new Set(ids.map(Number))];
    if (wanted.length === 0 || wanted.length !== ids.length) throw errors.validation("Choose each file once.");
    const files = await fileRepository.listByIdsForUpdate(wanted, conn);
    const usable = (file) =>
      file.status === FILE_STATUS.ACTIVE &&
      file.scan_status === SCAN_STATUS.CLEAN &&
      file.purpose === fromPurpose &&
      file.source_id == null &&
      Number(file.uploaded_by) === Number(actor.id) &&
      Number(file.campus_id) === Number(actor.activeCampusId);
    if (files.length !== wanted.length || !files.every(usable)) throw errors.validation("One of the files is no longer available. Remove it and upload it again.");
    await fileRepository.assignFiles(wanted, { purpose: purposeName, sensitivity, sourceModule: source.module, sourceId: source.id }, conn);
  },

  // Changes the purpose and sensitivity of files a module already owns (a document made secure, or no longer secure).
  // `among` lists the purposes the files may currently have, so files of another module are never touched.
  async reclassify(conn, ids, { purpose: purposeName, sensitivity, among }) {
    if (!conn) throw new Error("fileService.reclassify needs the caller's transaction connection.");
    purposeOf(purposeName);
    if (ids.length === 0) return;
    await fileRepository.reclassifyFiles(ids.map(Number), { purpose: purposeName, sensitivity, among }, conn);
  },

  // What a module may show about files it owns: name, type, size, sensitivity. Never the storage key or key material.
  async describe(ids) {
    if (ids.length === 0) return [];
    const rows = await fileRepository.listPublicByIds(ids.map(Number));
    return rows.map((f) => ({ id: Number(f.id), original_name: f.original_name, mime_type: f.mime_type, size_bytes: Number(f.size_bytes), sensitivity: f.sensitivity }));
  },

  // Marks the row DELETED (the audit trail keeps resolving) and removes the encrypted bytes from the storage server.
  async remove(actor, id) {
    const file = await loadAuthorizedFile(actor, id);
    // Some purposes keep their files for good (a document's versions are never changed or removed), and the right to
    // open such a file must never be enough to delete it.
    if (purposeOf(file.purpose).deletable === false) throw errors.forbidden("This file belongs to a record and cannot be deleted.");
    await assertActionOn(file.purpose, "delete");
    await withTransaction(async (conn) => {
      await fileRepository.markDeleted(file.id, actor.id, conn);
      await audit(actor, conn, { eventType: FILE_AUDIT.DELETED, entityId: file.id, summary: `File "${file.original_name}" deleted` });
    });
    await (await fileSettingsService.getDriver()).remove(file.storage_key).catch((error) => logger.error("Stored file removal failed", { error, fileId: file.id }));
  },

  // For the storage-check page: configuration health plus the newest files of a purpose. Never throws on bad config —
  // the page exists precisely to show what is wrong.
  async overview(actor, purposeName) {
    const purpose = purposeOf(purposeName);
    await requirePermission(actor, purpose.permission);
    const safely = async (work, fallback) => {
      try {
        return await work();
      } catch (error) {
        return { ok: false, reason: fallback ?? error.message };
      }
    };
    const scanner = await safely(async () => {
      const s = getScanner();
      return { name: s.name, ...(await s.health()) };
    });
    const driver = await safely(async () => {
      const d = await fileSettingsService.getDriver();
      return { name: d.name, ...(await d.health()) };
    });
    const encryption = await safely(async () => {
      loadKeyring();
      return { ok: true };
    }, "The file encryption key is missing or invalid.");
    const files = actor.activeCampusId == null ? [] : await fileRepository.listFiles({ campusId: actor.activeCampusId, purpose: purposeName });
    return { purpose: { name: purposeName, ...purpose }, scanner, driver, encryption, files, actions: await fileSettingsService.actionsFor(purposeName) };
  },
};
