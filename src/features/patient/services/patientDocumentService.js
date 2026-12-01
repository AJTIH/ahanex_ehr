import "server-only";
import { z } from "zod";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { SENSITIVITY } from "@/features/file/constants/file-constants";
import { fileService } from "@/features/file/services/fileService";
import { MAX_PATIENT_DOCUMENTS, PATIENT_DOCUMENT_PURPOSE } from "@/features/patient/constants/patient-constants";
import * as patientDocumentRepository from "@/features/patient/repositories/patientDocumentRepository";
import * as patientRepository from "@/features/patient/repositories/patientRepository";

// The owner service of a patient's documents (ID proof, address proof, referral letter, reports). It decides WHO may attach, list or open a
// document; every byte (upload, scan, encryption, one-time links) is the file engine's (fileService). Files are never deleted: Remove only
// hides the row. Audit rows name the patient by id and the document TYPE, never the title or the file name (rule 6).

const VIEW = "PATIENT.DOCUMENT.VIEW";
const ADD = "PATIENT.DOCUMENT.ADD";
const SOURCE_MODULE = "PATIENT";
const idSchema = z.coerce.number().int().positive();
const accessSchema = z.object({ mode: z.enum(["view", "download"]).default("view") });

const notFound = () => errors.notFound("This document was not found.");

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "patient_documents", ...entry }, conn);
}

async function loadPatient(actor, id, conn) {
  const patient = await patientRepository.getPatientById(id, conn);
  if (!patient || patient.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Patient not found.");
  return patient;
}

export const patientDocumentService = {
  // Inside the caller's transaction (register and edit): claims the files the user uploaded and links them to the patient.
  // `documents`: [{ fileId, docType, title }] already validated by the caller's schema. Needs PATIENT.DOCUMENT.ADD.
  // `visitId`: reference documents (docType REFERENCE) are saved with the visit the registration booked.
  async attach(actor, conn, patient, documents, { visitId = null } = {}) {
    if (!documents || documents.length === 0) return [];
    await requirePermission(actor, ADD);
    const active = await patientDocumentRepository.countActive(patient.id, conn);
    if (active + documents.length > MAX_PATIENT_DOCUMENTS) throw errors.validation(`A patient can have at most ${MAX_PATIENT_DOCUMENTS} documents. Remove one first.`);
    await fileService.claim(actor, conn, documents.map((d) => d.fileId), {
      fromPurpose: PATIENT_DOCUMENT_PURPOSE,
      purpose: PATIENT_DOCUMENT_PURPOSE,
      sensitivity: SENSITIVITY.NORMAL,
      source: { module: SOURCE_MODULE, id: patient.id },
    });
    const ids = [];
    for (const doc of documents) {
      try {
        const id = await patientDocumentRepository.insertDocument({ campusId: actor.activeCampusId, patientId: patient.id, visitId, docType: doc.docType, fileId: doc.fileId, title: doc.title, createdBy: actor.id }, conn);
        ids.push(id);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Patient document added (${doc.docType})`, newValues: { patientId: patient.id, docType: doc.docType } });
      } catch (error) {
        if (isDuplicateEntryError(error)) throw errors.conflict("This file is already attached to a patient.");
        throw error;
      }
    }
    return ids;
  },

  // The patient's documents (active, and removed ones when asked). Needs the Document View right; metadata comes from the file engine.
  // canAdd tells the screen whether to offer upload and remove; canOpen whether the file engine will open them (its right is campus-wide).
  async list(actor, rawPatientId, { includeInactive = false } = {}) {
    const patientId = idSchema.parse(rawPatientId);
    if (!hasPermission(actor, VIEW)) return { canView: false, canAdd: false, documents: [] };
    await loadPatient(actor, patientId);
    const rows = await patientDocumentRepository.listDocuments(patientId, { includeInactive });
    const files = new Map((await fileService.describe(rows.map((row) => row.fileId))).map((file) => [file.id, file]));
    return {
      canView: true,
      canAdd: hasPermission(actor, ADD),
      documents: rows.map((row) => {
        const file = files.get(row.fileId);
        return { id: row.id, docType: row.docType, visitId: row.visitId, visitNo: row.visitNo, title: row.title, isActive: row.isActive, createdAt: row.createdAt, fileName: file?.original_name ?? null, mimeType: file?.mime_type ?? null, sizeBytes: file?.size_bytes ?? null };
      }),
    };
  },

  // Removing hides the row; the file stays in the file engine (it is never deleted). A row of another patient is "not found".
  async remove(actor, rawPatientId, rawDocumentId) {
    await requirePermission(actor, ADD);
    const patientId = idSchema.parse(rawPatientId);
    const documentId = idSchema.parse(rawDocumentId);
    return withTransaction(async (conn) => {
      await loadPatient(actor, patientId, conn);
      const row = await patientDocumentRepository.getForUpdate(patientId, documentId, conn);
      if (!row || row.campusId !== Number(actor.activeCampusId)) throw notFound();
      if (!row.isActive) return { id: row.id };
      await patientDocumentRepository.setActive(patientId, documentId, false, actor.id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: row.id, summary: `Patient document removed (${row.docType})`, newValues: { patientId, docType: row.docType, changed: "isActive" } });
      return { id: row.id };
    });
  },

  // Step 1 of opening a document: the same right as listing, then the file engine issues a link that works once for 60 seconds. The engine
  // re-checks its own permission at the file's campus and writes its own audit row.
  async requestAccess(actor, rawPatientId, rawDocumentId, rawInput) {
    await requirePermission(actor, VIEW);
    const patientId = idSchema.parse(rawPatientId);
    const documentId = idSchema.parse(rawDocumentId);
    const { mode } = accessSchema.parse(rawInput ?? {});
    await loadPatient(actor, patientId);
    const row = await patientDocumentRepository.getDocument(patientId, documentId);
    if (!row || row.campusId !== Number(actor.activeCampusId)) throw notFound();
    const access = await fileService.requestAccess(actor, row.fileId, { mode });
    return { url: `/api/files/download/${access.token}`, name: access.name, mime: access.mime, size: access.size, viewOnly: access.viewOnly, expiresInSeconds: 60 };
  },
};
