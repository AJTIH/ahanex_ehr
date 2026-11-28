import "server-only";
import { requireSensitive } from "@/lib/auth/sensitive";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { SENSITIVITY } from "@/features/file/constants/file-constants";
import { fileService } from "@/features/file/services/fileService";
import * as documentRepository from "@/features/profile/repositories/documentRepository";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { MAX_DOCUMENTS, PHOTO_PURPOSE, PURPOSE_OF_KIND } from "@/features/profile/lib/profile-constants";
import { addDocumentSchema, accessSchema, documentIdSchema, setPhotoSchema } from "@/features/profile/validations/document-validation";
import { personIdSchema } from "@/features/profile/validations/profile-validation";

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const DOCUMENT = "HR.PROFILE.DOCUMENT";
const SENSITIVE = "HR.SENSITIVE.VIEW";
const SOURCE_MODULE = "PERSON";

// The owner service of the profile's documents and photo. It decides WHO may attach, list or open a document of a person; every byte
// (upload, scan, encryption, one-time links) is the file engine's (fileService). Files are never deleted: Remove only hides the row.

const recordOf = (term) => (term ? { organizationId: term.organization_id, departmentId: term.department_id } : null);
// A right held for part of the campus counts only for a person in that part (their current term); a person with no term only for campus-wide.
function holds(actor, code, term) {
  const scope = resolveScope(actor, code);
  const record = recordOf(term);
  return scope.all || Boolean(record && scopeAllows(scope, record, actor));
}
// The file engine checks its own permission campus-wide only, so a right held for part of the campus cannot open or upload a file
// through it. These helpers keep the page from offering what the engine would refuse (and from writing a denial audit row on each load).
const engineAllows = (actor, code) => resolveScope(actor, code).all;
// Both keys, WITHOUT writing an audit row: used to decide what a list shows. An ID proof needs the sensitive right for this person's
// scope AND the user's own switch.
const hasBothKeys = (actor, term) => Boolean(actor.sensitiveAccess) && holds(actor, SENSITIVE, term);
// Both keys, enforced: requireSensitive audits a denial (switch off / no right); a right held only for another part of the campus is refused too.
async function requireBothKeys(actor, term) {
  await requireSensitive(actor, SENSITIVE);
  if (!holds(actor, SENSITIVE, term)) throw errors.forbidden();
}

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}
// Rows here are personal data: the audit row names the entry, the person and the KIND, never the title, the note or the file name.
const writeAudit = (actor, conn, { eventType, summary, personId, id, extra }) =>
  audit(actor, conn, { eventType, entityType: "person_documents", entityId: Number(id), summary, oldValues: null, newValues: { personId: Number(personId), ...extra } });

const notFound = () => errors.notFound("This document was not found.");

export const profileDocumentService = {
  // The person's documents. Needs the profile View right; ordinary documents need the Document right for this person (without it they are
  // not listed, only counted in hiddenCount); an ID proof without BOTH keys comes back as { id, kind, isActive, restricted: true } with no
  // title, note, file name, size or date. Metadata comes from the file engine (describe: never storage keys or key material).
  async list(actor, rawPersonId, { includeInactive = false } = {}) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, VIEW, conn);
      const canView = holds(actor, DOCUMENT, term) && engineAllows(actor, DOCUMENT);
      const bothKeys = hasBothKeys(actor, term) && engineAllows(actor, SENSITIVE);
      const rows = await documentRepository.listDocuments(personId, { includeInactive }, conn);
      if (!canView) return { canView: false, canAdd: false, canAddIdProof: false, hiddenCount: rows.filter((row) => row.isActive).length, documents: [] };

      const open = rows.filter((row) => row.kind !== "ID_PROOF" || bothKeys);
      const files = new Map((await fileService.describe(open.map((row) => row.fileId))).map((file) => [file.id, file]));
      const documents = rows.map((row) => {
        if (row.kind === "ID_PROOF" && !bothKeys) return { id: row.id, kind: "ID_PROOF", isActive: row.isActive, restricted: true };
        const file = files.get(row.fileId);
        return {
          id: row.id,
          kind: row.kind,
          title: row.title,
          note: row.note,
          isActive: row.isActive,
          createdAt: row.createdAt,
          restricted: false,
          fileName: file?.original_name ?? null,
          mimeType: file?.mime_type ?? null,
          sizeBytes: file?.size_bytes ?? null,
          viewOnly: file?.sensitivity === SENSITIVITY.VIEW_ONLY,
        };
      });
      return { canView: true, canAdd: true, canAddIdProof: bothKeys, hiddenCount: 0, documents };
    });
  },

  // Attaches a file the actor has already uploaded (POST /api/files/upload?purpose=PROFILE_DOCUMENT or PROFILE_ID_DOCUMENT) to the person.
  // The engine claims it inside this transaction: only a clean, still unattached file of the right purpose, uploaded by THIS user at this
  // campus, can be claimed, so a file id typed by hand cannot pull in somebody else's file, and the same file cannot be attached twice.
  async add(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = addDocumentSchema.parse(input);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, DOCUMENT, conn);
      if (data.kind === "ID_PROOF") await requireBothKeys(actor, term);
      await profileRepository.lockPerson(personId, conn); // serialises this person's writes, so the bound below cannot be raced
      if ((await documentRepository.countActiveDocuments(personId, conn)) >= MAX_DOCUMENTS) throw errors.validation(`A person can have at most ${MAX_DOCUMENTS} documents. Remove one first.`);

      const purpose = PURPOSE_OF_KIND(data.kind);
      await fileService.claim(actor, conn, [data.fileId], {
        fromPurpose: purpose,
        purpose,
        sensitivity: data.kind === "ID_PROOF" ? SENSITIVITY.VIEW_ONLY : SENSITIVITY.NORMAL,
        source: { module: SOURCE_MODULE, id: personId },
      });
      let id;
      try {
        id = await documentRepository.insertDocument(personId, { kind: data.kind, fileId: data.fileId, title: data.title, note: data.note }, actor.id, conn);
      } catch (error) {
        if (isDuplicateEntryError(error)) throw errors.conflict("This file is already attached to a profile."); // the unique key on file_id is the backstop
        throw error;
      }
      await writeAudit(actor, conn, { eventType: "CREATE", summary: "Profile: document added", personId, id, extra: { kind: data.kind } });
      return { id };
    });
  },

  // Removing hides the row; the file stays in the file engine (it is never deleted). A row of another person is "not found".
  async deactivate(actor, rawPersonId, rawDocumentId) {
    const personId = personIdSchema.parse(rawPersonId);
    const documentId = documentIdSchema.parse(rawDocumentId);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, DOCUMENT, conn);
      await profileRepository.lockPerson(personId, conn);
      const row = await documentRepository.getForUpdate(personId, documentId, conn);
      if (!row || row.isPhoto) throw notFound(); // the photo is changed with setPhoto, not removed here
      if (row.kind === "ID_PROOF") await requireBothKeys(actor, term);
      if (!row.isActive) return { id: row.id };
      await documentRepository.setActive(personId, documentId, false, actor.id, conn);
      await writeAudit(actor, conn, { eventType: "UPDATE", summary: "Profile: document removed", personId, id: row.id, extra: { kind: row.kind, changed: ["isActive"] } });
      return { id: row.id };
    });
  },

  // Step 1 of opening a document: the same checks as listing (and both keys for an ID proof, whose file is view-only), then the file engine
  // issues a link that works once for 60 seconds. Returns what /api/files/[id]/access returns, so the same viewer code can use it.
  async requestAccess(actor, rawPersonId, rawDocumentId, rawInput) {
    const personId = personIdSchema.parse(rawPersonId);
    const documentId = documentIdSchema.parse(rawDocumentId);
    const { mode } = accessSchema.parse(rawInput);
    // The checks run in one short transaction; the engine then opens its own (it writes its own audit row), so it is called afterwards.
    const fileId = await withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, DOCUMENT, conn);
      const row = await documentRepository.getDocument(personId, documentId, conn);
      if (!row) throw notFound();
      if (row.kind === "ID_PROOF") await requireBothKeys(actor, term);
      return row.fileId;
    });
    return fileAccess(actor, fileId, mode);
  },

  // Makes the uploaded image the person's current photo; the previous photo stays, inactive (the same transaction).
  async setPhoto(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = setPhotoSchema.parse(input);
    return withTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, EDIT, conn);
      await profileRepository.lockPerson(personId, conn);
      await fileService.claim(actor, conn, [data.fileId], { fromPurpose: PHOTO_PURPOSE, purpose: PHOTO_PURPOSE, sensitivity: SENSITIVITY.NORMAL, source: { module: SOURCE_MODULE, id: personId } });
      await documentRepository.deactivatePhotos(personId, actor.id, conn);
      const id = await documentRepository.insertDocument(personId, { kind: "OTHER", fileId: data.fileId, isPhoto: true }, actor.id, conn);
      await writeAudit(actor, conn, { eventType: "CREATE", summary: "Profile: photo changed", personId, id, extra: { photo: true } });
      return { id };
    });
  },

  // For the header: is there a photo? Needs the profile View right. The image itself is served by the file engine's one-time link
  // (requestPhotoAccess); nothing here carries the file.
  async getPhoto(actor, rawPersonId) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, VIEW, conn);
      if (!engineAllows(actor, VIEW)) return null; // scoped right: the engine would refuse the image, so none is offered
      const photo = await documentRepository.getCurrentPhoto(personId, conn);
      return photo ? { documentId: photo.id } : null;
    });
  },

  // A one-time link to view the current photo (the header asks for one when it renders and again when it expires).
  async requestPhotoAccess(actor, rawPersonId) {
    const personId = personIdSchema.parse(rawPersonId);
    const fileId = await withTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, VIEW, conn);
      if (!engineAllows(actor, VIEW)) throw errors.notFound("There is no photo.");
      const photo = await documentRepository.getCurrentPhoto(personId, conn);
      if (!photo) throw errors.notFound("There is no photo.");
      return photo.fileId;
    });
    return fileAccess(actor, fileId, "view");
  },
};

// The engine's access result in the shape the browser needs. The engine re-checks its own permission at the file's campus and writes its
// own audit row; the link is bound to this user and session and works once.
async function fileAccess(actor, fileId, mode) {
  const access = await fileService.requestAccess(actor, fileId, { mode });
  return { url: `/api/files/download/${access.token}`, name: access.name, mime: access.mime, size: access.size, viewOnly: access.viewOnly, canPrint: access.canPrint, watermark: access.watermark ?? null, expiresInSeconds: 60 };
}
