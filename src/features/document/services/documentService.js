import "server-only";
import { hasPermission, requireScope } from "@/lib/auth/authorization";
import { requireDocUnlocked } from "@/lib/auth/doc-gate";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { PAGE_SIZE, parsePage } from "@/lib/pagination";
import { auditService } from "@/services/auditService";
import { sequenceService } from "@/services/sequenceService";
import { SENSITIVITY } from "@/features/file/constants/file-constants";
import { fileService } from "@/features/file/services/fileService";
import { employeeService } from "@/features/employee/services/employeeService";
import * as documentRepository from "@/features/document/repositories/documentRepository";
import { addVersionSchema, createDocumentSchema, documentFilterSchema, updateDocumentSchema } from "@/features/document/validations/document-validation";

const FILE_PURPOSE = "DOCUMENT";
const SECURE_PURPOSE = "DOCUMENT_SECURE";
const FILE_SOURCE = "document_versions"; // stored_files.source_module of a document's files; source_id is the version
const CUSTODIAN_FIELDS = { OWNER: "ownerEmployeeId", SAFE_CUSTODIAN: "safeEmployeeId", EXECUTION_CUSTODIAN: "executionEmployeeId" };

const notFound = () => new AppError("Document not found.", { code: "DOCUMENT_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "documents", ...entry }, conn);
}

// Documents belong to the whole campus, so their rights are campus-wide only.
async function requireCampusWide(actor, permission) {
  requireDocUnlocked(actor); // the Document module needs the one-time-code unlock on this session
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

const inCampus = (actor, row) => row && Number(row.campus_id) === Number(actor.activeCampusId);
const usable = (actor, row) => inCampus(actor, row) && Boolean(Number(row.is_active));
const canOpenSecure = (actor) => hasPermission(actor, "DOC.DOCUMENT.SECURE");

// Today's calendar date at the campus (Asia/Kolkata), as YYYY-MM-DD.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
// The date and time the user typed are campus time; the stored instant is UTC (rule 10).
const toInstant = (day, time) => new Date(`${day}T${time}:00${documentRepository.CAMPUS_OFFSET}`);

const filePurposeOf = (isSecure) => ({ purpose: isSecure ? SECURE_PURPOSE : FILE_PURPOSE, sensitivity: isSecure ? SENSITIVITY.VIEW_ONLY : SENSITIVITY.NORMAL });

// Every choice on the form is checked here: it exists, is active, is of this campus, and fits the rules its masters set.
// Returns the values to store (fields that do not apply are emptied).
async function checkDetails(actor, data) {
  const [entity, stream, group, category] = await Promise.all([
    documentRepository.getEntity(data.legalEntityId),
    documentRepository.getStream(data.streamId),
    documentRepository.getGroup(data.groupId),
    documentRepository.getCategory(data.categoryId),
  ]);
  if (!usable(actor, entity)) throw errors.validation("Choose an active trust or company.");
  if (!usable(actor, stream)) throw errors.validation("Choose an active stream.");
  if (!usable(actor, group)) throw errors.validation("Choose an active group.");
  if (!usable(actor, category)) throw errors.validation("Choose an active category.");
  // A document is filed under a sub category, or under a nested category where the sub category has any.
  if (Number(category.level_no) === 1) throw errors.validation("Choose a sub category under the master category.");
  if (Number(category.level_no) === 2 && Number(category.active_children) > 0) throw errors.validation("This sub category has nested categories. Choose one of them.");

  let organizationId = null;
  if (Number(stream.is_institution_required)) {
    if (data.organizationId == null) throw errors.validation("This stream needs an institution.");
    const organization = await documentRepository.getOrganization(data.organizationId);
    if (!usable(actor, organization)) throw errors.validation("Choose an active institution.");
    organizationId = data.organizationId;
  }

  const needsValidity = Boolean(Number(group.is_validity_required));
  if (needsValidity && (!data.validFrom || !data.validTo)) throw errors.validation("This group needs both validity dates.");
  // Someone must be responsible for renewing a document that expires.
  if (needsValidity && data.executionEmployeeId == null) throw errors.validation("Choose the execution custodian: the person who renews this document.");

  if (data.roomId != null) {
    const room = await documentRepository.getRoom(data.roomId);
    if (!usable(actor, room)) throw errors.validation("Choose an active room.");
  }

  // Custodians must be active employees of this campus (employeeService owns the HR tables).
  const custodianIds = Object.values(CUSTODIAN_FIELDS).map((field) => data[field]).filter((id) => id != null);
  const people = await employeeService.describe(actor, custodianIds);
  for (const id of custodianIds) if (!people.get(Number(id))?.active) throw errors.validation("Each custodian must be an active employee.");

  return {
    ...data,
    organizationId,
    validFrom: needsValidity ? data.validFrom : null,
    validTo: needsValidity ? data.validTo : null,
    documentAt: toInstant(data.documentDate, data.documentTime),
  };
}

// A secure document's files are view-only, and only PDFs and images can be viewed. A Word or Excel file in a secure
// document could be opened by nobody, so it is refused.
const VIEWABLE = /^(image\/|application\/pdf$)/;
async function assertViewable(fileIds) {
  const files = await fileService.describe(fileIds);
  if (files.some((file) => !VIEWABLE.test(file.mime_type))) throw errors.validation("A secure document can hold only PDF and image files, because its files are view-only.");
}

const custodiansOf = (data) => Object.entries(CUSTODIAN_FIELDS).map(([type, field]) => ({ type, employeeId: data[field] == null ? null : Number(data[field]) }));

async function loadOwn(actor, id) {
  const document = await documentRepository.getDocument(id);
  if (!inCampus(actor, document)) throw notFound();
  return document;
}

// Adds who is responsible to list rows / a document: { OWNER: {...}, SAFE_CUSTODIAN: {...}, EXECUTION_CUSTODIAN: {...} }.
async function custodianMap(actor, documentIds) {
  const rows = await documentRepository.listCurrentCustodians(documentIds);
  const people = await employeeService.describe(actor, rows.map((r) => r.employee_id));
  const byDocument = new Map();
  for (const row of rows) {
    const key = Number(row.document_id);
    if (!byDocument.has(key)) byDocument.set(key, {});
    byDocument.get(key)[row.custodian_type] = people.get(Number(row.employee_id)) ?? { id: Number(row.employee_id), name: "Unknown employee", employeeNo: "", department: null, active: false };
  }
  return byDocument;
}

export const documentService = {
  // One page of documents plus the four figures above the list. `query` is the page's raw search parameters.
  async list(actor, query = {}) {
    await requireCampusWide(actor, "DOC.DOCUMENT.VIEW");
    const filters = documentFilterSchema.parse({ q: query.q, view: query.view, entityId: query.entityId, masterId: query.masterId, groupId: query.groupId });
    const page = parsePage(query.page);
    const [items, total, counts] = await Promise.all([
      documentRepository.listDocuments(actor.activeCampusId, filters, page),
      documentRepository.countDocuments(actor.activeCampusId, filters),
      documentRepository.countViews(actor.activeCampusId),
    ]);
    const custodians = await custodianMap(actor, items.map((d) => Number(d.id)));
    const secureAllowed = canOpenSecure(actor);
    return {
      items: items.map((d) => ({ ...d, custodians: custodians.get(Number(d.id)) ?? {}, locked: Boolean(Number(d.is_secure)) && !secureAllowed })),
      total,
      page,
      pageSize: PAGE_SIZE,
      filters,
      counts,
    };
  },

  // One document with its versions, files, custodians and where the original is kept.
  async get(actor, id) {
    await requireCampusWide(actor, "DOC.DOCUMENT.VIEW");
    const document = await loadOwn(actor, id);
    // A secure document can be listed (with a lock) but not opened without the secure right.
    if (Number(document.is_secure) && !canOpenSecure(actor)) throw errors.forbidden("This is a secure document. You need the secure-document right to open it.");

    const [versions, versionFiles, custodians, room] = await Promise.all([
      documentRepository.listVersions(id),
      documentRepository.listVersionFiles(id),
      custodianMap(actor, [Number(id)]),
      document.room_id == null ? null : documentRepository.getRoom(document.room_id),
    ]);
    const files = await fileService.describe(versionFiles.map((f) => Number(f.stored_file_id)));
    const fileById = new Map(files.map((f) => [f.id, f]));
    return {
      ...document,
      custodians: custodians.get(Number(id)) ?? {},
      room: room && { id: Number(room.id), name: room.room_name, floorId: Number(room.floor_id), floor: room.floor_name, buildingId: Number(room.building_id), building: room.building_name },
      versions: versions.map((v) => ({
        ...v,
        files: versionFiles.filter((f) => Number(f.document_version_id) === Number(v.id)).map((f) => fileById.get(Number(f.stored_file_id))).filter(Boolean),
      })),
    };
  },

  // The choice lists of the upload form and the list's filters.
  async formOptions(actor) {
    await requireCampusWide(actor, "DOC.DOCUMENT.VIEW");
    const o = await documentRepository.listFormOptions(actor.activeCampusId);
    return {
      entities: o.entities.map((e) => ({ id: Number(e.id), code: e.code, name: e.name })),
      streams: o.streams.map((s) => ({ id: Number(s.id), name: s.name, needsInstitution: Boolean(Number(s.is_institution_required)) })),
      groups: o.groups.map((g) => ({ id: Number(g.id), name: g.name, needsValidity: Boolean(Number(g.is_validity_required)) })),
      categories: o.categories.map((c) => ({ id: Number(c.id), parentId: c.parent_category_id == null ? null : Number(c.parent_category_id), levelNo: Number(c.level_no), categoryNo: c.category_no == null ? null : Number(c.category_no), name: c.name })),
      organizations: o.organizations.map((x) => ({ id: Number(x.id), name: x.name })),
      buildings: o.buildings.map((b) => ({ id: Number(b.id), name: b.name })),
      floors: o.floors.map((f) => ({ id: Number(f.id), buildingId: Number(f.building_id), name: f.name })),
      rooms: o.rooms.map((r) => ({ id: Number(r.id), floorId: Number(r.floor_id), name: r.name })),
    };
  },

  // The employee search behind the custodian fields. Only for people who may add or edit documents.
  async searchEmployees(actor, q) {
    requireDocUnlocked(actor);
    const scope = await requireScope(actor, hasPermission(actor, "DOC.DOCUMENT.ADD") ? "DOC.DOCUMENT.ADD" : "DOC.DOCUMENT.EDIT");
    if (!scope.all) throw errors.forbidden();
    return employeeService.searchForPicker(actor, q);
  },

  async create(actor, input) {
    requireDocUnlocked(actor); // locked sessions are refused before anything else, whatever the input
    const data = createDocumentSchema.parse(input);
    await requireCampusWide(actor, "DOC.DOCUMENT.ADD");
    // Without the secure right nobody can create a secure document: they could not open it afterwards.
    if (data.isSecure && !canOpenSecure(actor)) throw errors.forbidden("You need the secure-document right to make a document secure.");
    const values = await checkDetails(actor, data);
    if (values.isSecure) await assertViewable(data.fileIds);
    const day = today();

    return withTransaction(async (conn) => {
      // DOC-2026-000001: one sequence per campus and year, issued in this transaction (rule 11).
      const year = Number(day.slice(0, 4));
      const number = await sequenceService.nextNumber(conn, { campusId: actor.activeCampusId, documentType: "DOCUMENT", year });
      const documentNo = `DOC-${year}-${String(number).padStart(6, "0")}`;
      const id = await documentRepository.insertDocument({ ...values, campusId: actor.activeCampusId, documentNo, createdBy: actor.id }, conn);
      const versionId = await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: day, changeNote: null, uploadedBy: actor.id }, conn);
      // The files were uploaded (scanned, encrypted) before this save; here they become this version's files.
      await fileService.claim(actor, conn, data.fileIds, { fromPurpose: FILE_PURPOSE, ...filePurposeOf(values.isSecure), source: { module: FILE_SOURCE, id: versionId } });
      await documentRepository.insertVersionFiles(versionId, data.fileIds, conn);
      for (const custodian of custodiansOf(values)) {
        if (custodian.employeeId != null) await documentRepository.insertCustodian({ documentId: id, custodianType: custodian.type, employeeId: custodian.employeeId, effectiveFrom: day, createdBy: actor.id }, conn);
      }
      await audit(actor, conn, {
        eventType: "CREATE",
        entityId: id,
        summary: `Document ${documentNo} created with ${data.fileIds.length} file${data.fileIds.length === 1 ? "" : "s"}`,
        newValues: { documentNo, title: values.title, categoryId: values.categoryId, groupId: values.groupId, isSecure: values.isSecure, files: data.fileIds.length },
      });
      return { id, documentNo };
    });
  },

  // Details can change while the document is a draft and not archived. Files are never replaced: add a new version.
  async update(actor, id, input) {
    requireDocUnlocked(actor); // locked sessions are refused before anything else, whatever the input
    const data = updateDocumentSchema.parse(input);
    await requireCampusWide(actor, "DOC.DOCUMENT.EDIT");
    const document = await loadOwn(actor, id);
    const wasSecure = Boolean(Number(document.is_secure));
    // Without the secure right nobody can change a secure document, or make one secure and lock themselves out of it.
    if ((wasSecure || data.isSecure) && !canOpenSecure(actor)) throw errors.forbidden("You need the secure-document right for this.");
    if (Number(document.is_archived)) throw errors.conflict("Restore the document before changing it.");
    if (document.status !== "DRAFT") throw errors.conflict("Only a draft can be changed.");
    const values = await checkDetails(actor, data);
    if (values.isSecure && !wasSecure) await assertViewable((await documentRepository.listVersionFiles(id)).map((f) => Number(f.stored_file_id)));
    const day = today();
    const current = (await custodianMap(actor, [Number(id)])).get(Number(id)) ?? {};

    await withTransaction(async (conn) => {
      await documentRepository.updateDocument(id, { ...values, updatedBy: actor.id }, conn);
      // A change of custodian closes the old row and adds a new one, so who was responsible when stays on record.
      for (const custodian of custodiansOf(values)) {
        const before = current[custodian.type]?.id ?? null;
        if (before === custodian.employeeId) continue;
        if (before != null) await documentRepository.closeCustodian(id, custodian.type, day, conn);
        if (custodian.employeeId != null) await documentRepository.insertCustodian({ documentId: id, custodianType: custodian.type, employeeId: custodian.employeeId, effectiveFrom: day, createdBy: actor.id }, conn);
      }
      if (wasSecure !== values.isSecure) {
        const files = await documentRepository.listVersionFiles(id, conn);
        await fileService.reclassify(conn, files.map((f) => Number(f.stored_file_id)), { ...filePurposeOf(values.isSecure), among: [FILE_PURPOSE, SECURE_PURPOSE] });
      }
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Document ${document.document_no} updated`,
        oldValues: { title: document.title, categoryId: Number(document.category_id), groupId: Number(document.group_id), isSecure: wasSecure },
        newValues: { title: values.title, categoryId: values.categoryId, groupId: values.groupId, isSecure: values.isSecure },
      });
    });
  },

  // A new version: its own set of files and a note saying what changed. Earlier versions stay as they are.
  async addVersion(actor, id, input) {
    requireDocUnlocked(actor); // locked sessions are refused before anything else, whatever the input
    const data = addVersionSchema.parse(input);
    await requireCampusWide(actor, "DOC.DOCUMENT.ADD");
    const document = await loadOwn(actor, id);
    const isSecure = Boolean(Number(document.is_secure));
    if (isSecure && !canOpenSecure(actor)) throw errors.forbidden("You need the secure-document right for this.");
    if (Number(document.is_archived)) throw errors.conflict("Restore the document before adding a version.");
    const day = today();
    if (data.versionDate && data.versionDate > day) throw errors.validation("The version date cannot be in the future.");
    if (isSecure) await assertViewable(data.fileIds);

    return withTransaction(async (conn) => {
      const locked = await documentRepository.lockDocument(id, conn);
      const versionNo = Number(locked.current_version_no) + 1;
      const versionId = await documentRepository.insertVersion({ documentId: id, versionNo, versionDate: data.versionDate ?? day, changeNote: data.changeNote, uploadedBy: actor.id }, conn);
      await fileService.claim(actor, conn, data.fileIds, { fromPurpose: FILE_PURPOSE, ...filePurposeOf(isSecure), source: { module: FILE_SOURCE, id: versionId } });
      await documentRepository.insertVersionFiles(versionId, data.fileIds, conn);
      await documentRepository.setCurrentVersion(id, versionNo, actor.id, conn);
      // A new version of an approved document must be approved again.
      if (locked.status === "APPROVED" || locked.status === "REJECTED") await documentRepository.reopenAsDraft(id, actor.id, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: Number(id),
        summary: `Document ${document.document_no}: version ${versionNo} added with ${data.fileIds.length} file${data.fileIds.length === 1 ? "" : "s"}`,
        newValues: { versionNo, files: data.fileIds.length, changeNote: data.changeNote },
      });
      return { versionNo };
    });
  },

  // Approves a draft directly (there is no review step): the current version becomes the approved one.
  async approve(actor, id) {
    await requireCampusWide(actor, "DOC.DOCUMENT.EDIT");
    const document = await loadOwn(actor, id);
    if (Number(document.is_secure) && !canOpenSecure(actor)) throw errors.forbidden("You need the secure-document right for this.");
    if (Number(document.is_archived)) throw errors.conflict("Restore the document before approving it.");
    if (document.status !== "DRAFT") throw errors.conflict("Only a draft can be approved.");

    return withTransaction(async (conn) => {
      const locked = await documentRepository.lockDocument(id, conn);
      if (locked.status !== "DRAFT") throw errors.conflict("Only a draft can be approved.");
      if ((await documentRepository.approveDraft(id, actor.id, conn)) !== 1) throw errors.conflict("Only a draft can be approved.");
      await audit(actor, conn, { eventType: "UPDATE", entityId: Number(id), summary: `Document ${document.document_no} approved (version ${Number(locked.current_version_no)})` });
      return { id: Number(id), status: "APPROVED" };
    });
  },

  // Archive, never delete: an archived document leaves the default list and can be restored.
  async setArchived(actor, id, archived) {
    await requireCampusWide(actor, "DOC.DOCUMENT.EDIT");
    const document = await loadOwn(actor, id);
    if (Number(document.is_secure) && !canOpenSecure(actor)) throw errors.forbidden("You need the secure-document right for this.");
    if (Boolean(Number(document.is_archived)) === Boolean(archived)) return;
    await withTransaction(async (conn) => {
      await documentRepository.setArchived(id, Boolean(archived), actor.id, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: Number(id), summary: `Document ${document.document_no} ${archived ? "archived" : "restored"}` });
    });
  },
};
