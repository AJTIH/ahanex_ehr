import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextNumber: vi.fn(async () => 7) } }));
// The two engines the Doc service calls (rule 2). Their own rules are tested in their own files.
vi.mock("@/features/file/services/fileService", () => ({ fileService: { claim: vi.fn(), reclassify: vi.fn(), describe: vi.fn() } }));
vi.mock("@/features/employee/services/employeeService", () => ({ employeeService: { describe: vi.fn(), searchForPicker: vi.fn() } }));
vi.mock("@/features/document/repositories/documentRepository", () => ({
  approveDraft: vi.fn(),
  reopenAsDraft: vi.fn(),
  CAMPUS_OFFSET: "+05:30",
  listDocuments: vi.fn(),
  countDocuments: vi.fn(),
  countViews: vi.fn(),
  getDocument: vi.fn(),
  lockDocument: vi.fn(),
  insertDocument: vi.fn(),
  updateDocument: vi.fn(),
  setCurrentVersion: vi.fn(),
  setArchived: vi.fn(),
  insertVersion: vi.fn(),
  insertVersionFiles: vi.fn(),
  listVersions: vi.fn(),
  listVersionFiles: vi.fn(),
  listCurrentCustodians: vi.fn(),
  closeCustodian: vi.fn(),
  insertCustodian: vi.fn(),
  getEntity: vi.fn(),
  getStream: vi.fn(),
  getGroup: vi.fn(),
  getCategory: vi.fn(),
  getOrganization: vi.fn(),
  getRoom: vi.fn(),
  listFormOptions: vi.fn(),
}));

const repo = await import("@/features/document/repositories/documentRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { withTransaction } = await import("@/lib/db/transaction");
const { fileService } = await import("@/features/file/services/fileService");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { documentService } = await import("@/features/document/services/documentService");

const ENTITY = 2;
const STREAM = 3; // does not ask for an institution
const ACADEMIC = 4; // asks for the institution
const RENEWAL = 5; // needs validity dates (and so an execution custodian)
const PERMANENT = 6; // no validity dates
const SUB = 20; // a sub category without nested categories
const ORG = 8;
const ROOM = 70;
const OWNER = 41;
const SAFE = 42;
const RENEWER = 43;
const TODAY = "2026-11-19"; // the campus date of the fake clock below

const person = (id, patch = {}) => ({ id, employeeNo: `EMP00${id}`, name: `Person ${id}`, department: "Administration", active: true, ...patch });
const ROOM_ROW = { id: ROOM, room_name: "Board Room", is_active: 1, floor_id: 7, floor_name: "Ground Floor", building_id: 6, building_name: "Administration Block", campus_id: 1 };

// Document 9: a draft of the Renewal group, not secure, not archived, owner 41 and execution custodian 43.
const doc = (patch = {}) => ({
  id: 9, campus_id: 1, document_no: "DOC-2026-000007", title: "Fire NOC", description: null, status: "DRAFT", is_secure: 0, current_version_no: 1,
  legal_entity_id: ENTITY, entity_code: "QMT", entity_name: "Quilon Medical Trust", stream_id: STREAM, stream_name: "Hospital related",
  group_id: RENEWAL, group_name: "Renewal documents", organization_id: null, category_id: SUB, category_level: 2,
  master_id: 10, master_no: 4, master_name: "Buildings & Infrastructure", sub_id: SUB, sub_name: "Fire safety", nested_name: null,
  document_date: "2026-03-10", document_time: "09:30", valid_from: "2026-01-01", valid_to: "2026-12-31", days_left: 42, room_id: null, is_archived: 0,
  ...patch,
});
const CUSTODIAN_ROWS = [
  { document_id: 9, custodian_type: "OWNER", employee_id: OWNER, effective_from: "2026-03-10" },
  { document_id: 9, custodian_type: "EXECUTION_CUSTODIAN", employee_id: RENEWER, effective_from: "2026-03-10" },
];

const ALL_RIGHTS = ["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.ADD", "DOC.DOCUMENT.EDIT", "DOC.DOCUMENT.SECURE"];
const manager = makeActor({ permissions: ALL_RIGHTS });
// Everything except the secure right.
const clerk = makeActor({ permissions: ALL_RIGHTS.filter((code) => code !== "DOC.DOCUMENT.SECURE") });

// The Document module needs the one-time-code unlock on the session: a locked session is refused by every method.
describe("document one-time-code gate", () => {
  const locked = makeActor({ permissions: ALL_RIGHTS, docUnlocked: false });
  it.each([
    ["list", (a) => documentService.list(a, {})],
    ["get", (a) => documentService.get(a, 1)],
    ["formOptions", (a) => documentService.formOptions(a)],
    ["searchEmployees", (a) => documentService.searchEmployees(a, "a")],
    ["create", (a) => documentService.create(a, {})],
    ["update", (a) => documentService.update(a, 1, {})],
    ["addVersion", (a) => documentService.addVersion(a, 1, {})],
    ["approve", (a) => documentService.approve(a, 1)],
    ["setArchived", (a) => documentService.setArchived(a, 1, true)],
  ])("%s is refused with DOC_LOCKED while locked", async (_name, call) => {
    await expect(call(locked)).rejects.toMatchObject({ code: "DOC_LOCKED", status: 403 });
  });
});

const validUpdate = {
  legalEntityId: ENTITY, streamId: STREAM, organizationId: "", categoryId: SUB, groupId: RENEWAL, title: "Fire NOC", description: "",
  documentDate: "2026-03-10", documentTime: "09:30", validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: false,
  ownerEmployeeId: OWNER, safeEmployeeId: "", executionEmployeeId: RENEWER, roomId: "",
};
const validCreate = { ...validUpdate, fileIds: [101, 102] };
const permanent = { groupId: PERMANENT, validFrom: "", validTo: "", executionEmployeeId: "" };
const validVersion = { versionDate: "", changeNote: "Renewed for 2027", fileIds: [201] };

const noWrites = () => {
  expect(sequenceService.nextNumber).not.toHaveBeenCalled();
  expect(repo.insertDocument).not.toHaveBeenCalled();
  expect(repo.updateDocument).not.toHaveBeenCalled();
  expect(repo.insertVersion).not.toHaveBeenCalled();
  expect(repo.insertVersionFiles).not.toHaveBeenCalled();
  expect(repo.setCurrentVersion).not.toHaveBeenCalled();
  expect(repo.setArchived).not.toHaveBeenCalled();
  expect(repo.closeCustodian).not.toHaveBeenCalled();
  expect(repo.insertCustodian).not.toHaveBeenCalled();
  expect(fileService.claim).not.toHaveBeenCalled();
  expect(fileService.reclassify).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  // 06:00 UTC is 11:30 the same day at the campus (Asia/Kolkata).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T06:00:00Z`));

  sequenceService.nextNumber.mockResolvedValue(7);
  fileService.claim.mockResolvedValue(undefined);
  fileService.reclassify.mockResolvedValue(undefined);
  fileService.describe.mockImplementation(async (ids) => ids.map((id) => ({ id, original_name: `file-${id}.pdf`, mime_type: "application/pdf", size_bytes: 1000 + id, sensitivity: "NORMAL" })));
  employeeService.describe.mockImplementation(async (_actor, ids) => new Map(ids.map(Number).map((id) => [id, person(id)])));
  employeeService.searchForPicker.mockResolvedValue([]);

  repo.listDocuments.mockResolvedValue([doc()]);
  repo.countDocuments.mockResolvedValue(1);
  repo.countViews.mockResolvedValue({ total: 1, expiring: 0, expired: 0, drafts: 1 });
  repo.getDocument.mockResolvedValue(doc());
  repo.lockDocument.mockResolvedValue({ id: 9, current_version_no: 1, status: "DRAFT" });
  repo.approveDraft.mockResolvedValue(1);
  repo.reopenAsDraft.mockResolvedValue(undefined);
  repo.insertDocument.mockResolvedValue(9);
  repo.updateDocument.mockResolvedValue(undefined);
  repo.setCurrentVersion.mockResolvedValue(undefined);
  repo.setArchived.mockResolvedValue(undefined);
  repo.insertVersion.mockResolvedValue(77);
  repo.insertVersionFiles.mockResolvedValue(undefined);
  repo.listVersions.mockResolvedValue([{ id: 77, version_no: 1, version_date: "2026-03-10", change_note: null, uploaded_by_name: "User 10", uploaded_at: "2026-03-10 09:31" }]);
  repo.listVersionFiles.mockResolvedValue([{ document_version_id: 77, stored_file_id: 101 }, { document_version_id: 77, stored_file_id: 102 }]);
  repo.listCurrentCustodians.mockResolvedValue(CUSTODIAN_ROWS);
  repo.closeCustodian.mockResolvedValue(undefined);
  repo.insertCustodian.mockResolvedValue(undefined);
  repo.getEntity.mockImplementation(async (id) => ({ id: Number(id), campus_id: 1, code: "QMT", is_active: 1 }));
  repo.getStream.mockImplementation(async (id) => ({ id: Number(id), campus_id: 1, is_institution_required: Number(id) === ACADEMIC ? 1 : 0, is_active: 1 }));
  repo.getGroup.mockImplementation(async (id) => ({ id: Number(id), campus_id: 1, is_validity_required: Number(id) === RENEWAL ? 1 : 0, is_active: 1 }));
  repo.getCategory.mockImplementation(async (id) => ({ id: Number(id), campus_id: 1, level_no: 2, is_active: 1, active_children: 0 }));
  repo.getOrganization.mockImplementation(async (id) => ({ id: Number(id), campus_id: 1, is_active: 1 }));
  repo.getRoom.mockResolvedValue(ROOM_ROW);
  repo.listFormOptions.mockResolvedValue({ entities: [], streams: [], groups: [], categories: [], organizations: [], buildings: [], floors: [], rooms: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

// Documents belong to the whole campus: every right is campus-wide only, so a scoped right opens nothing.
authorizationCases({
  name: "documentService.list",
  right: "DOC.DOCUMENT.VIEW",
  call: (actor) => documentService.list(actor, {}),
  untouched: () => expect(repo.listDocuments).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "documentService.get (document 9)",
  right: "DOC.DOCUMENT.VIEW",
  call: (actor) => documentService.get(actor, 9),
  untouched: () => expect(repo.getDocument).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "documentService.formOptions",
  right: "DOC.DOCUMENT.VIEW",
  call: (actor) => documentService.formOptions(actor),
  untouched: () => expect(repo.listFormOptions).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "documentService.create",
  right: "DOC.DOCUMENT.ADD",
  call: (actor) => documentService.create(actor, validCreate),
  untouched: noWrites,
});

authorizationCases({
  name: "documentService.update (document 9)",
  right: "DOC.DOCUMENT.EDIT",
  call: (actor) => documentService.update(actor, 9, validUpdate),
  untouched: () => {
    expect(repo.getDocument).not.toHaveBeenCalled();
    noWrites();
  },
});

authorizationCases({
  name: "documentService.addVersion (document 9)",
  right: "DOC.DOCUMENT.ADD",
  call: (actor) => documentService.addVersion(actor, 9, validVersion),
  untouched: () => {
    expect(repo.getDocument).not.toHaveBeenCalled();
    noWrites();
  },
});

authorizationCases({
  name: "documentService.setArchived (document 9)",
  right: "DOC.DOCUMENT.EDIT",
  call: (actor) => documentService.setArchived(actor, 9, true),
  untouched: () => {
    expect(repo.getDocument).not.toHaveBeenCalled();
    noWrites();
  },
});

// The employee search is open to whoever may add OR edit documents, campus-wide.
for (const right of ["DOC.DOCUMENT.ADD", "DOC.DOCUMENT.EDIT"]) {
  authorizationCases({
    name: "documentService.searchEmployees",
    right,
    call: (actor) => documentService.searchEmployees(actor, "as"),
    untouched: () => expect(employeeService.searchForPicker).not.toHaveBeenCalled(),
  });
}

describe("documentService.list", () => {
  it("needs the View right (the menu right, or the right to add, is not enough)", async () => {
    const actor = makeActor({ permissions: ["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.ADD", "DOC.DOCUMENT.EDIT", "DOC.DOCUMENT.SECURE"] });
    await expect(documentService.list(actor, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listDocuments).not.toHaveBeenCalled();
    expect(repo.countViews).not.toHaveBeenCalled();
  });

  it("by default shows the view ALL of the actor's campus, first page, with total, page size and the four counts", async () => {
    repo.countDocuments.mockResolvedValue(73);
    repo.countViews.mockResolvedValue({ total: 73, expiring: 4, expired: 2, drafts: 70 });
    const result = await documentService.list(manager, {});
    const filters = { q: "", view: "ALL", entityId: null, masterId: null, groupId: null };
    expect(repo.listDocuments).toHaveBeenCalledWith(1, filters, 1);
    expect(repo.countDocuments).toHaveBeenCalledWith(1, filters);
    expect(repo.countViews).toHaveBeenCalledWith(1);
    expect(result).toMatchObject({ total: 73, page: 1, pageSize: 50, filters, counts: { total: 73, expiring: 4, expired: 2, drafts: 70 } });
    expect(result.items).toHaveLength(1);
  });

  it("works without a query object at all", async () => {
    await expect(documentService.list(manager)).resolves.toMatchObject({ page: 1, filters: { view: "ALL" } });
  });

  it("passes the search, the view, the filters and the page to the query as data", async () => {
    const result = await documentService.list(manager, { q: "  fire ", view: "EXPIRING", entityId: "2", masterId: "10", groupId: "5", page: "3" });
    const filters = { q: "fire", view: "EXPIRING", entityId: 2, masterId: 10, groupId: 5 };
    expect(repo.listDocuments).toHaveBeenCalledWith(1, filters, 3);
    expect(repo.countDocuments).toHaveBeenCalledWith(1, filters);
    expect(result).toMatchObject({ page: 3, filters });
  });

  it("an invalid view, filter or page is dropped rather than failing the page", async () => {
    const result = await documentService.list(manager, { view: "EVERYTHING", entityId: "1 OR 1=1", masterId: "abc", groupId: "-4", page: "zz" });
    expect(repo.listDocuments.mock.calls[0][1]).toEqual({ q: "", view: "ALL", entityId: null, masterId: null, groupId: null });
    expect(result.page).toBe(1);
  });

  it("a secure document is listed with `locked` for a user without the secure right, and unlocked for one who has it", async () => {
    repo.listDocuments.mockResolvedValue([doc(), doc({ id: 10, is_secure: 1 }), doc({ id: 11, is_secure: "1" })]);
    const forClerk = await documentService.list(clerk, {});
    expect(forClerk.items.map((d) => [d.id, d.locked])).toEqual([[9, false], [10, true], [11, true]]);
    const forManager = await documentService.list(manager, {});
    expect(forManager.items.map((d) => d.locked)).toEqual([false, false, false]);
  });

  it("the secure right held at another campus does not unlock", async () => {
    repo.listDocuments.mockResolvedValue([doc({ is_secure: 1 })]);
    const actor = makeActor({ permissions: ["DOC.DOCUMENT.VIEW"], elsewhere: ["DOC.DOCUMENT.SECURE"] });
    expect((await documentService.list(actor, {})).items[0].locked).toBe(true);
  });

  it("attaches the current custodians of the listed documents, by type", async () => {
    repo.listDocuments.mockResolvedValue([doc(), doc({ id: 10 })]);
    repo.listCurrentCustodians.mockResolvedValue([
      ...CUSTODIAN_ROWS,
      { document_id: "10", custodian_type: "OWNER", employee_id: "42" },
    ]);
    const result = await documentService.list(manager, {});
    expect(repo.listCurrentCustodians).toHaveBeenCalledWith([9, 10]);
    expect(employeeService.describe).toHaveBeenCalledWith(manager, [OWNER, RENEWER, "42"]);
    expect(result.items[0].custodians).toEqual({ OWNER: person(OWNER), EXECUTION_CUSTODIAN: person(RENEWER) });
    expect(result.items[1].custodians).toEqual({ OWNER: person(42) });
  });

  it("a document without custodian rows gets an empty object, and an employee HR no longer returns is named as unknown", async () => {
    repo.listDocuments.mockResolvedValue([doc(), doc({ id: 10 })]);
    repo.listCurrentCustodians.mockResolvedValue([{ document_id: 9, custodian_type: "OWNER", employee_id: 99 }]);
    employeeService.describe.mockResolvedValue(new Map());
    const result = await documentService.list(manager, {});
    expect(result.items[0].custodians).toEqual({ OWNER: { id: 99, name: "Unknown employee", employeeNo: "", department: null, active: false } });
    expect(result.items[1].custodians).toEqual({});
  });

  it("reading the list writes nothing to the audit trail", async () => {
    await documentService.list(manager, {});
    expect(auditService.record).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("documentService.get", () => {
  it("returns the document with its custodians and its versions, each carrying its own files in order", async () => {
    repo.listVersions.mockResolvedValue([
      { id: 78, version_no: 2, version_date: "2026-06-01", change_note: "Renewed", uploaded_by_name: "User 10", uploaded_at: "2026-06-01 10:00" },
      { id: 77, version_no: 1, version_date: "2026-03-10", change_note: null, uploaded_by_name: "User 10", uploaded_at: "2026-03-10 09:31" },
    ]);
    repo.listVersionFiles.mockResolvedValue([
      { document_version_id: 77, stored_file_id: 101 },
      { document_version_id: "77", stored_file_id: "102" },
      { document_version_id: 78, stored_file_id: 103 },
    ]);
    const result = await documentService.get(manager, 9);
    expect(repo.listVersions).toHaveBeenCalledWith(9);
    expect(repo.listVersionFiles).toHaveBeenCalledWith(9);
    expect(fileService.describe).toHaveBeenCalledWith([101, 102, 103]);
    expect(result).toMatchObject({ id: 9, document_no: "DOC-2026-000007", room: null });
    expect(result.custodians).toEqual({ OWNER: person(OWNER), EXECUTION_CUSTODIAN: person(RENEWER) });
    expect(result.versions.map((v) => [v.version_no, v.files.map((f) => f.id)])).toEqual([[2, [103]], [1, [101, 102]]]);
    expect(result.versions[1].files[0]).toEqual({ id: 101, original_name: "file-101.pdf", mime_type: "application/pdf", size_bytes: 1101, sensitivity: "NORMAL" });
    expect(result.versions[0]).toMatchObject({ id: 78, change_note: "Renewed", version_date: "2026-06-01" });
  });

  it("a file the file engine no longer returns (deleted) is left out, not shown broken", async () => {
    fileService.describe.mockResolvedValue([{ id: 102, original_name: "kept.pdf", mime_type: "application/pdf", size_bytes: 5, sensitivity: "NORMAL" }]);
    const result = await documentService.get(manager, 9);
    expect(result.versions[0].files.map((f) => f.id)).toEqual([102]);
  });

  it("says where the paper original is kept when a room is set, and reads no room otherwise", async () => {
    await documentService.get(manager, 9);
    expect(repo.getRoom).not.toHaveBeenCalled();

    repo.getDocument.mockResolvedValue(doc({ room_id: ROOM }));
    const result = await documentService.get(manager, 9);
    expect(repo.getRoom).toHaveBeenCalledWith(ROOM);
    expect(result.room).toEqual({ id: ROOM, name: "Board Room", floorId: 7, floor: "Ground Floor", buildingId: 6, building: "Administration Block" });
  });

  it("is DOCUMENT_NOT_FOUND (404) for a missing document", async () => {
    repo.getDocument.mockResolvedValue(null);
    await expect(documentService.get(manager, 99)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    expect(repo.listVersions).not.toHaveBeenCalled();
  });

  it("a document of another campus is not found, even with every right", async () => {
    repo.getDocument.mockResolvedValue(doc({ campus_id: 2 }));
    await expect(documentService.get(manager, 9)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    expect(repo.listVersions).not.toHaveBeenCalled();
    expect(fileService.describe).not.toHaveBeenCalled();
  });

  it("a secure document is FORBIDDEN without the secure right, and nothing about it is read", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
    await expect(documentService.get(clerk, 9)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403, message: expect.stringMatching(/secure document/) });
    expect(repo.listVersions).not.toHaveBeenCalled();
    expect(repo.listVersionFiles).not.toHaveBeenCalled();
    expect(repo.listCurrentCustodians).not.toHaveBeenCalled();
    expect(fileService.describe).not.toHaveBeenCalled();
  });

  it("a secure document opens for a user with the secure right", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
    await expect(documentService.get(manager, 9)).resolves.toMatchObject({ id: 9, is_secure: 1 });
  });
});

describe("documentService.formOptions", () => {
  it("asks for the lists of the actor's campus and returns plain numbers and booleans", async () => {
    repo.listFormOptions.mockResolvedValue({
      entities: [{ id: "2", code: "QMT", name: "Quilon Medical Trust" }],
      streams: [{ id: 3, name: "Hospital related", is_institution_required: 0 }, { id: "4", name: "Academic", is_institution_required: "1" }],
      groups: [{ id: 5, name: "Renewal documents", is_validity_required: 1 }, { id: 6, name: "Permanent documents", is_validity_required: 0 }],
      categories: [
        { id: 10, parent_category_id: null, level_no: 1, category_no: 4, name: "Buildings & Infrastructure" },
        { id: "20", parent_category_id: "10", level_no: "2", category_no: null, name: "Fire safety" },
      ],
      organizations: [{ id: "8", name: "Travancore Dental College" }],
      buildings: [{ id: "6", name: "Administration Block" }],
      floors: [{ id: "7", building_id: "6", name: "Ground Floor" }],
      rooms: [{ id: "70", floor_id: "7", name: "Board Room" }],
    });
    const options = await documentService.formOptions(manager);
    expect(repo.listFormOptions).toHaveBeenCalledWith(1);
    expect(options).toEqual({
      entities: [{ id: 2, code: "QMT", name: "Quilon Medical Trust" }],
      streams: [{ id: 3, name: "Hospital related", needsInstitution: false }, { id: 4, name: "Academic", needsInstitution: true }],
      groups: [{ id: 5, name: "Renewal documents", needsValidity: true }, { id: 6, name: "Permanent documents", needsValidity: false }],
      categories: [
        { id: 10, parentId: null, levelNo: 1, categoryNo: 4, name: "Buildings & Infrastructure" },
        { id: 20, parentId: 10, levelNo: 2, categoryNo: null, name: "Fire safety" },
      ],
      organizations: [{ id: 8, name: "Travancore Dental College" }],
      buildings: [{ id: 6, name: "Administration Block" }],
      floors: [{ id: 7, buildingId: 6, name: "Ground Floor" }],
      rooms: [{ id: 70, floorId: 7, name: "Board Room" }],
    });
  });
});

describe("documentService.searchEmployees", () => {
  it("hands the search to the employee service and returns its rows", async () => {
    employeeService.searchForPicker.mockResolvedValue([person(OWNER)]);
    await expect(documentService.searchEmployees(manager, "per")).resolves.toEqual([person(OWNER)]);
    expect(employeeService.searchForPicker).toHaveBeenCalledWith(manager, "per");
  });

  it("is refused to someone who may only view documents", async () => {
    const viewer = makeActor({ permissions: ["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.VIEW", "DOC.DOCUMENT.SECURE"] });
    await expect(documentService.searchEmployees(viewer, "per")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(employeeService.searchForPicker).not.toHaveBeenCalled();
  });

  it("the Edit right alone is enough, also when the Add right is held only for part of the campus", async () => {
    const editor = makeActor({ permissions: ["DOC.DOCUMENT.EDIT"], scoped: { "DOC.DOCUMENT.ADD": { organizationIds: [3] } } });
    await expect(documentService.searchEmployees(editor, "per")).resolves.toEqual([]);
  });

  it("rights held only for part of the campus (both of them) are refused", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "DOC.DOCUMENT.ADD": { organizationIds: [3] }, "DOC.DOCUMENT.EDIT": { departmentIds: [30] } } });
    await expect(documentService.searchEmployees(scoped, "per")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(employeeService.searchForPicker).not.toHaveBeenCalled();
  });
});

// checkDetails is private: every rule is reached through create (update runs the very same check, see below).
describe("the details check (through documentService.create)", () => {
  const refused = async (input, message) => {
    await expect(documentService.create(manager, input)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400, message });
  };

  it.each([
    ["trust or company", "getEntity", "Choose an active trust or company."],
    ["stream", "getStream", "Choose an active stream."],
    ["group", "getGroup", "Choose an active group."],
    ["category", "getCategory", "Choose an active category."],
  ])("refuses a %s that is missing, of another campus or inactive", async (_label, lookup, message) => {
    const base = { id: 1, campus_id: 1, is_active: 1, level_no: 2, active_children: 0, is_institution_required: 0, is_validity_required: 1 };
    for (const row of [null, { ...base, campus_id: 2 }, { ...base, is_active: 0 }, { ...base, is_active: "0" }]) {
      repo[lookup].mockResolvedValue(row);
      await refused(validCreate, message);
    }
    noWrites();
  });

  it("looks the four masters up by the ids that were sent", async () => {
    await documentService.create(manager, validCreate);
    expect(repo.getEntity).toHaveBeenCalledWith(ENTITY);
    expect(repo.getStream).toHaveBeenCalledWith(STREAM);
    expect(repo.getGroup).toHaveBeenCalledWith(RENEWAL);
    expect(repo.getCategory).toHaveBeenCalledWith(SUB);
  });

  it("refuses a master category (level 1): a document is filed under a sub category", async () => {
    repo.getCategory.mockResolvedValue({ id: 10, campus_id: 1, level_no: 1, is_active: 1, active_children: 5 });
    await refused(validCreate, expect.stringMatching(/sub category under the master category/));
    noWrites();
  });

  it("refuses a sub category (level 2) that has active nested categories", async () => {
    for (const active_children of [1, "3"]) {
      repo.getCategory.mockResolvedValue({ id: SUB, campus_id: 1, level_no: 2, is_active: 1, active_children });
      await refused(validCreate, expect.stringMatching(/nested categories/));
    }
    noWrites();
  });

  it("accepts a sub category without active nested categories, and a nested category (level 3)", async () => {
    repo.getCategory.mockResolvedValue({ id: SUB, campus_id: 1, level_no: 2, is_active: 1, active_children: "0" });
    await expect(documentService.create(manager, validCreate)).resolves.toMatchObject({ id: 9 });
    repo.getCategory.mockResolvedValue({ id: 30, campus_id: 1, level_no: 3, is_active: 1, active_children: 0 });
    await expect(documentService.create(manager, { ...validCreate, categoryId: 30 })).resolves.toMatchObject({ id: 9 });
    expect(repo.insertDocument).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: 30 }), TX);
  });

  describe("institution", () => {
    it("a stream that asks for the institution is refused without one", async () => {
      await refused({ ...validCreate, streamId: ACADEMIC, organizationId: "" }, "This stream needs an institution.");
      expect(repo.getOrganization).not.toHaveBeenCalled();
      noWrites();
    });

    it("the institution must exist, be active and belong to this campus", async () => {
      for (const organization of [null, { id: ORG, campus_id: 2, is_active: 1 }, { id: ORG, campus_id: 1, is_active: 0 }]) {
        repo.getOrganization.mockResolvedValue(organization);
        await refused({ ...validCreate, streamId: ACADEMIC, organizationId: ORG }, "Choose an active institution.");
      }
      noWrites();
    });

    it("is stored when the stream asks for it", async () => {
      await documentService.create(manager, { ...validCreate, streamId: ACADEMIC, organizationId: String(ORG) });
      expect(repo.getOrganization).toHaveBeenCalledWith(ORG);
      expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ streamId: ACADEMIC, organizationId: ORG }), TX);
    });

    it("is stored as null when the stream does not ask for it, whatever was sent", async () => {
      await documentService.create(manager, { ...validCreate, organizationId: ORG });
      expect(repo.getOrganization).not.toHaveBeenCalled();
      expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ streamId: STREAM, organizationId: null }), TX);
    });
  });

  describe("validity dates and the execution custodian", () => {
    it("a group that needs validity is refused without both dates", async () => {
      for (const dates of [{ validFrom: "", validTo: "" }, { validFrom: "2026-01-01", validTo: "" }, { validFrom: "", validTo: "2026-12-31" }]) {
        await refused({ ...validCreate, ...dates }, "This group needs both validity dates.");
      }
      noWrites();
    });

    it("a group that needs validity is refused without an execution custodian (someone must renew it)", async () => {
      await refused({ ...validCreate, executionEmployeeId: "" }, expect.stringMatching(/execution custodian/));
      noWrites();
    });

    it("stores the dates when the group needs them", async () => {
      await documentService.create(manager, validCreate);
      expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ validFrom: "2026-01-01", validTo: "2026-12-31" }), TX);
    });

    it("a group without validity needs neither dates nor an execution custodian", async () => {
      await expect(documentService.create(manager, { ...validCreate, ...permanent })).resolves.toMatchObject({ id: 9 });
      expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ groupId: PERMANENT, validFrom: null, validTo: null }), TX);
      expect(repo.insertCustodian).toHaveBeenCalledTimes(1); // the owner only
    });

    it("a group without validity stores the dates as null even when they were sent, and keeps an execution custodian that was named", async () => {
      await documentService.create(manager, { ...validCreate, groupId: PERMANENT });
      expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ validFrom: null, validTo: null }), TX);
      expect(repo.insertCustodian).toHaveBeenCalledWith(expect.objectContaining({ custodianType: "EXECUTION_CUSTODIAN", employeeId: RENEWER }), TX);
    });
  });

  describe("room", () => {
    it("must exist, be active and stand on this campus", async () => {
      for (const room of [null, { ...ROOM_ROW, campus_id: 2 }, { ...ROOM_ROW, is_active: 0 }]) {
        repo.getRoom.mockResolvedValue(room);
        await refused({ ...validCreate, roomId: ROOM }, "Choose an active room.");
      }
      noWrites();
    });

    it("is stored when given, and not looked up when left empty", async () => {
      await documentService.create(manager, validCreate);
      expect(repo.getRoom).not.toHaveBeenCalled();
      expect(repo.insertDocument).toHaveBeenLastCalledWith(expect.objectContaining({ roomId: null }), TX);
      await documentService.create(manager, { ...validCreate, roomId: String(ROOM) });
      expect(repo.getRoom).toHaveBeenCalledWith(ROOM);
      expect(repo.insertDocument).toHaveBeenLastCalledWith(expect.objectContaining({ roomId: ROOM }), TX);
    });
  });

  describe("custodians", () => {
    it("asks the employee service (never the HR tables) about exactly the people who were named", async () => {
      await documentService.create(manager, { ...validCreate, safeEmployeeId: SAFE });
      expect(employeeService.describe).toHaveBeenCalledWith(manager, [OWNER, SAFE, RENEWER]);
      employeeService.describe.mockClear();
      await documentService.create(manager, { ...validCreate, ...permanent });
      expect(employeeService.describe).toHaveBeenCalledWith(manager, [OWNER]);
    });

    it("refuses a custodian HR does not know (another campus, or no such employee)", async () => {
      employeeService.describe.mockResolvedValue(new Map([[OWNER, person(OWNER)]])); // 43 is missing
      await refused(validCreate, "Each custodian must be an active employee.");
      noWrites();
    });

    it("refuses a custodian who has left, whichever of the three it is", async () => {
      for (const gone of [OWNER, SAFE, RENEWER]) {
        employeeService.describe.mockImplementation(async (_actor, ids) => new Map(ids.map((id) => [id, person(id, { active: id !== gone })])));
        await refused({ ...validCreate, safeEmployeeId: SAFE }, "Each custodian must be an active employee.");
      }
      noWrites();
    });
  });

  it("turns the campus date and time into the UTC instant that is stored (09:30 at the campus is 04:00 UTC)", async () => {
    await documentService.create(manager, validCreate);
    expect(repo.insertDocument.mock.calls[0][0].documentAt).toEqual(new Date("2026-03-10T04:00:00.000Z"));
    // Just after midnight at the campus is still the previous day in UTC.
    await documentService.create(manager, { ...validCreate, documentDate: "2026-03-10", documentTime: "00:15" });
    expect(repo.insertDocument.mock.calls[1][0].documentAt).toEqual(new Date("2026-03-09T18:45:00.000Z"));
  });
});

describe("documentService.create", () => {
  it("issues the number, then writes the document, version 1, its files, the custodians and the audit row in one transaction", async () => {
    await expect(documentService.create(manager, validCreate)).resolves.toEqual({ id: 9, documentNo: "DOC-2026-000007" });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(sequenceService.nextNumber).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "DOCUMENT", year: 2026 });
    expect(repo.insertDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        campusId: 1, documentNo: "DOC-2026-000007", title: "Fire NOC", description: null, legalEntityId: ENTITY, streamId: STREAM, organizationId: null,
        categoryId: SUB, groupId: RENEWAL, validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: false, roomId: null, createdBy: manager.id,
        documentAt: new Date("2026-03-10T04:00:00.000Z"),
      }),
      TX,
    );
    expect(repo.insertVersion).toHaveBeenCalledWith({ documentId: 9, versionNo: 1, versionDate: TODAY, changeNote: null, uploadedBy: manager.id }, TX);
    expect(fileService.claim).toHaveBeenCalledTimes(1);
    expect(fileService.claim).toHaveBeenCalledWith(manager, TX, [101, 102], {
      fromPurpose: "DOCUMENT", purpose: "DOCUMENT", sensitivity: "NORMAL", source: { module: "document_versions", id: 77 },
    });
    expect(repo.insertVersionFiles).toHaveBeenCalledWith(77, [101, 102], TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "CREATE",
        entityType: "documents",
        entityId: 9,
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        summary: "Document DOC-2026-000007 created with 2 files",
        newValues: { documentNo: "DOC-2026-000007", title: "Fire NOC", categoryId: SUB, groupId: RENEWAL, isSecure: false, files: 2 },
      }),
      TX,
    );
  });

  it("does the steps in order: number, document, version, claim, version files, custodians, audit", async () => {
    await documentService.create(manager, validCreate);
    const order = [sequenceService.nextNumber, repo.insertDocument, repo.insertVersion, fileService.claim, repo.insertVersionFiles, repo.insertCustodian, auditService.record].map(
      (mock) => mock.mock.invocationCallOrder[0],
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("inserts only the custodians that were given, from today, and never a row for an empty one", async () => {
    await documentService.create(manager, validCreate);
    expect(repo.insertCustodian.mock.calls).toEqual([
      [{ documentId: 9, custodianType: "OWNER", employeeId: OWNER, effectiveFrom: TODAY, createdBy: manager.id }, TX],
      [{ documentId: 9, custodianType: "EXECUTION_CUSTODIAN", employeeId: RENEWER, effectiveFrom: TODAY, createdBy: manager.id }, TX],
    ]);
    repo.insertCustodian.mockClear();
    await documentService.create(manager, { ...validCreate, safeEmployeeId: String(SAFE) });
    expect(repo.insertCustodian.mock.calls.map(([row]) => [row.custodianType, row.employeeId])).toEqual([["OWNER", OWNER], ["SAFE_CUSTODIAN", SAFE], ["EXECUTION_CUSTODIAN", RENEWER]]);
    expect(repo.closeCustodian).not.toHaveBeenCalled();
  });

  it("the number is DOC-<year>-<6 digits>, zero-padded, and grows past six digits instead of repeating", async () => {
    for (const [issued, expected] of [[1, "DOC-2026-000001"], [123456, "DOC-2026-123456"], [1234567, "DOC-2026-1234567"]]) {
      sequenceService.nextNumber.mockResolvedValue(issued);
      await expect(documentService.create(manager, validCreate)).resolves.toMatchObject({ documentNo: expected });
    }
    expect(repo.insertDocument.mock.calls.map(([row]) => row.documentNo)).toEqual(["DOC-2026-000001", "DOC-2026-123456", "DOC-2026-1234567"]);
  });

  it("the year of the number, and the date of version 1, are the campus calendar's (Asia/Kolkata)", async () => {
    // 20:00 UTC on 31 December is already 01:30 on 1 January at the campus.
    vi.setSystemTime(new Date("2026-12-31T20:00:00Z"));
    await expect(documentService.create(manager, validCreate)).resolves.toMatchObject({ documentNo: "DOC-2027-000007" });
    expect(sequenceService.nextNumber).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "DOCUMENT", year: 2027 });
    expect(repo.insertVersion).toHaveBeenCalledWith(expect.objectContaining({ versionDate: "2027-01-01" }), TX);
    expect(repo.insertCustodian).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: "2027-01-01" }), TX);
  });

  it("the number, the status and the version come from the server: what the client sends is ignored", async () => {
    await documentService.create(manager, { ...validCreate, documentNo: "DOC-1999-000001", status: "APPROVED", versionNo: 9, campusId: 2, createdBy: 99 });
    expect(repo.insertDocument.mock.calls[0][0]).toMatchObject({ documentNo: "DOC-2026-000007", campusId: 1, createdBy: manager.id });
    expect(repo.insertDocument.mock.calls[0][0]).not.toHaveProperty("status");
    expect(repo.insertVersion.mock.calls[0][0].versionNo).toBe(1);
  });

  it("a secure document's files are claimed under the secure purpose and stored view-only", async () => {
    await documentService.create(manager, { ...validCreate, isSecure: true });
    expect(fileService.claim).toHaveBeenCalledWith(manager, TX, [101, 102], {
      fromPurpose: "DOCUMENT", purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", source: { module: "document_versions", id: 77 },
    });
    expect(repo.insertDocument).toHaveBeenCalledWith(expect.objectContaining({ isSecure: true }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ isSecure: true }) }), TX);
  });

  it("one file reads as '1 file' in the audit summary", async () => {
    await documentService.create(manager, { ...validCreate, fileIds: [101] });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Document DOC-2026-000007 created with 1 file", newValues: expect.objectContaining({ files: 1 }) }), TX);
  });

  it("validates the input before anything else", async () => {
    await expect(documentService.create(manager, { ...validCreate, title: " " })).rejects.toMatchObject({ name: "ZodError" });
    await expect(documentService.create(manager, { ...validCreate, fileIds: [] })).rejects.toMatchObject({ name: "ZodError" });
    await expect(documentService.create(manager, { ...validCreate, validTo: "2025-12-31" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getEntity).not.toHaveBeenCalled();
    expect(employeeService.describe).not.toHaveBeenCalled();
    noWrites();
  });

  it("a file that cannot be claimed is thrown out of the transaction (so the document rolls back): no file rows, no custodians, no audit row", async () => {
    const refusal = Object.assign(new Error("One of the files is no longer available. Remove it and upload it again."), { code: "VALIDATION_ERROR", status: 400 });
    fileService.claim.mockRejectedValue(refusal);
    await expect(documentService.create(manager, validCreate)).rejects.toBe(refusal);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.insertVersionFiles).not.toHaveBeenCalled();
    expect(repo.insertCustodian).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a failure late in the transaction is thrown too, and no audit row is written", async () => {
    repo.insertCustodian.mockRejectedValue(new Error("connection lost"));
    await expect(documentService.create(manager, validCreate)).rejects.toThrow("connection lost");
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("the audit row never carries the description", async () => {
    await documentService.create(manager, { ...validCreate, description: "Kept in the red folder" });
    expect(JSON.stringify(auditService.record.mock.calls[0][0])).not.toMatch(/red folder/);
  });
});

describe("documentService.update", () => {
  it("updates the details and audits old and new values in the same transaction", async () => {
    await expect(documentService.update(manager, 9, { ...validUpdate, title: " Fire NOC 2027 ", description: "Renewed copy" })).resolves.toBeUndefined();
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.updateDocument).toHaveBeenCalledWith(
      9,
      expect.objectContaining({
        title: "Fire NOC 2027", description: "Renewed copy", legalEntityId: ENTITY, streamId: STREAM, organizationId: null, categoryId: SUB, groupId: RENEWAL,
        validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: false, roomId: null, updatedBy: manager.id, documentAt: new Date("2026-03-10T04:00:00.000Z"),
      }),
      TX,
    );
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "documents",
        entityId: 9,
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        summary: "Document DOC-2026-000007 updated",
        oldValues: { title: "Fire NOC", categoryId: SUB, groupId: RENEWAL, isSecure: false },
        newValues: { title: "Fire NOC 2027", categoryId: SUB, groupId: RENEWAL, isSecure: false },
      }),
      TX,
    );
  });

  it("the entity id in the audit row is a number even when the id came from the URL as text", async () => {
    await documentService.update(manager, "9", validUpdate);
    expect(auditService.record.mock.calls[0][0].entityId).toBe(9);
  });

  it("never touches the number, the versions or the files", async () => {
    await documentService.update(manager, 9, { ...validUpdate, fileIds: [301], documentNo: "DOC-1999-000001" });
    expect(sequenceService.nextNumber).not.toHaveBeenCalled();
    expect(repo.insertVersion).not.toHaveBeenCalled();
    expect(repo.insertVersionFiles).not.toHaveBeenCalled();
    expect(fileService.claim).not.toHaveBeenCalled();
    expect(repo.updateDocument.mock.calls[0][1]).not.toHaveProperty("fileIds");
    expect(repo.updateDocument.mock.calls[0][1]).not.toHaveProperty("documentNo");
  });

  it("validates the input before reading the document", async () => {
    await expect(documentService.update(manager, 9, { ...validUpdate, title: "" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(documentService.update(manager, 9, { ...validUpdate, documentTime: "25:00" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getDocument).not.toHaveBeenCalled();
    noWrites();
  });

  it("is DOCUMENT_NOT_FOUND (404) for a missing document or one of another campus", async () => {
    repo.getDocument.mockResolvedValue(null);
    await expect(documentService.update(manager, 99, validUpdate)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    repo.getDocument.mockResolvedValue(doc({ campus_id: 2 }));
    await expect(documentService.update(manager, 9, validUpdate)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    noWrites();
  });

  it("an archived document is refused until it is restored", async () => {
    for (const is_archived of [1, "1"]) {
      repo.getDocument.mockResolvedValue(doc({ is_archived }));
      await expect(documentService.update(manager, 9, validUpdate)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "Restore the document before changing it." });
    }
    expect(repo.getEntity).not.toHaveBeenCalled();
    noWrites();
  });

  it("only a draft can be changed", async () => {
    for (const status of ["IN_REVIEW", "APPROVED"]) {
      repo.getDocument.mockResolvedValue(doc({ status }));
      await expect(documentService.update(manager, 9, validUpdate)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "Only a draft can be changed." });
    }
    expect(repo.getEntity).not.toHaveBeenCalled();
    noWrites();
  });

  it("runs the same details check as create", async () => {
    repo.getGroup.mockResolvedValue({ id: RENEWAL, campus_id: 1, is_validity_required: 1, is_active: 0 });
    await expect(documentService.update(manager, 9, validUpdate)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose an active group." });
    repo.getGroup.mockResolvedValue({ id: RENEWAL, campus_id: 1, is_validity_required: 1, is_active: 1 });
    await expect(documentService.update(manager, 9, { ...validUpdate, executionEmployeeId: "" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/execution custodian/) });
    repo.getCategory.mockResolvedValue({ id: 10, campus_id: 1, level_no: 1, is_active: 1, active_children: 0 });
    await expect(documentService.update(manager, 9, validUpdate)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    noWrites();
  });

  it("stores the institution and the validity dates as null when the new stream and group do not ask for them", async () => {
    await documentService.update(manager, 9, { ...validUpdate, organizationId: ORG, groupId: PERMANENT });
    expect(repo.updateDocument).toHaveBeenCalledWith(9, expect.objectContaining({ organizationId: null, validFrom: null, validTo: null, groupId: PERMANENT }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ oldValues: expect.objectContaining({ groupId: RENEWAL }), newValues: expect.objectContaining({ groupId: PERMANENT }) }), TX);
  });

  describe("secure documents", () => {
    const message = "You need the secure-document right for this.";

    it("a secure document cannot be changed without the secure right, even to make it not secure", async () => {
      repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
      await expect(documentService.update(clerk, 9, { ...validUpdate, isSecure: true })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403, message });
      await expect(documentService.update(clerk, 9, { ...validUpdate, isSecure: false })).rejects.toMatchObject({ code: "FORBIDDEN", message });
      noWrites();
    });

    it("a document cannot be made secure without the secure right (nobody locks themselves out)", async () => {
      await expect(documentService.update(clerk, 9, { ...validUpdate, isSecure: true })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403, message });
      noWrites();
    });

    it("the secure right held at another campus does not count", async () => {
      const actor = makeActor({ permissions: ["DOC.DOCUMENT.EDIT"], elsewhere: ["DOC.DOCUMENT.SECURE"] });
      await expect(documentService.update(actor, 9, { ...validUpdate, isSecure: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
      noWrites();
    });

    it("an ordinary document needs no secure right to be edited", async () => {
      await expect(documentService.update(clerk, 9, { ...validUpdate, title: "Renamed" })).resolves.toBeUndefined();
      expect(repo.updateDocument).toHaveBeenCalledTimes(1);
    });

    it("making a document secure moves ALL its files to the secure purpose, view-only, inside the transaction", async () => {
      repo.listVersionFiles.mockResolvedValue([
        { document_version_id: 77, stored_file_id: 101 },
        { document_version_id: 77, stored_file_id: "102" },
        { document_version_id: 78, stored_file_id: 103 },
      ]);
      await documentService.update(manager, 9, { ...validUpdate, isSecure: true });
      expect(repo.listVersionFiles).toHaveBeenCalledWith(9, TX);
      expect(fileService.reclassify).toHaveBeenCalledTimes(1);
      expect(fileService.reclassify).toHaveBeenCalledWith(TX, [101, 102, 103], { purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", among: ["DOCUMENT", "DOCUMENT_SECURE"] });
      expect(repo.updateDocument).toHaveBeenCalledWith(9, expect.objectContaining({ isSecure: true }), TX);
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ oldValues: expect.objectContaining({ isSecure: false }), newValues: expect.objectContaining({ isSecure: true }) }), TX);
    });

    it("making a secure document ordinary again moves its files back", async () => {
      repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
      await documentService.update(manager, 9, { ...validUpdate, isSecure: false });
      expect(fileService.reclassify).toHaveBeenCalledWith(TX, [101, 102], { purpose: "DOCUMENT", sensitivity: "NORMAL", among: ["DOCUMENT", "DOCUMENT_SECURE"] });
    });

    it("the files are left alone when the secure flag does not change", async () => {
      await documentService.update(manager, 9, validUpdate);
      repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
      await documentService.update(manager, 9, { ...validUpdate, isSecure: true });
      expect(fileService.reclassify).not.toHaveBeenCalled();
      expect(repo.listVersionFiles).not.toHaveBeenCalled();
    });

    it("a failing reclassification is thrown out of the transaction, with no audit row", async () => {
      fileService.reclassify.mockRejectedValue(new Error("connection lost"));
      await expect(documentService.update(manager, 9, { ...validUpdate, isSecure: true })).rejects.toThrow("connection lost");
      expect(auditService.record).not.toHaveBeenCalled();
    });
  });

  describe("custodians (effective-dated history)", () => {
    it("unchanged custodians are not touched", async () => {
      await documentService.update(manager, 9, { ...validUpdate, title: "Renamed" });
      expect(repo.listCurrentCustodians).toHaveBeenCalledWith([9]);
      expect(repo.closeCustodian).not.toHaveBeenCalled();
      expect(repo.insertCustodian).not.toHaveBeenCalled();
    });

    it("a changed custodian closes the old row today and inserts a new one, in the same transaction; the others stay", async () => {
      await documentService.update(manager, 9, { ...validUpdate, ownerEmployeeId: "44" });
      expect(repo.closeCustodian.mock.calls).toEqual([[9, "OWNER", TODAY, TX]]);
      expect(repo.insertCustodian.mock.calls).toEqual([[{ documentId: 9, custodianType: "OWNER", employeeId: 44, effectiveFrom: TODAY, createdBy: manager.id }, TX]]);
      expect(repo.closeCustodian.mock.invocationCallOrder[0]).toBeLessThan(repo.insertCustodian.mock.invocationCallOrder[0]);
      expect(repo.updateDocument.mock.invocationCallOrder[0]).toBeLessThan(repo.closeCustodian.mock.invocationCallOrder[0]);
    });

    it("a newly named custodian is only inserted (there is no row to close)", async () => {
      await documentService.update(manager, 9, { ...validUpdate, safeEmployeeId: SAFE });
      expect(repo.closeCustodian).not.toHaveBeenCalled();
      expect(repo.insertCustodian.mock.calls).toEqual([[{ documentId: 9, custodianType: "SAFE_CUSTODIAN", employeeId: SAFE, effectiveFrom: TODAY, createdBy: manager.id }, TX]]);
    });

    it("a removed custodian is only closed (no new row)", async () => {
      repo.listCurrentCustodians.mockResolvedValue([...CUSTODIAN_ROWS, { document_id: 9, custodian_type: "SAFE_CUSTODIAN", employee_id: SAFE }]);
      await documentService.update(manager, 9, validUpdate); // no safe custodian any more
      expect(repo.closeCustodian.mock.calls).toEqual([[9, "SAFE_CUSTODIAN", TODAY, TX]]);
      expect(repo.insertCustodian).not.toHaveBeenCalled();
    });

    it("the execution custodian can be removed once the group no longer needs validity", async () => {
      await documentService.update(manager, 9, { ...validUpdate, ...permanent });
      expect(repo.closeCustodian.mock.calls).toEqual([[9, "EXECUTION_CUSTODIAN", TODAY, TX]]);
      expect(repo.insertCustodian).not.toHaveBeenCalled();
    });

    it("all three can change in one save", async () => {
      repo.listCurrentCustodians.mockResolvedValue([...CUSTODIAN_ROWS, { document_id: 9, custodian_type: "SAFE_CUSTODIAN", employee_id: SAFE }]);
      await documentService.update(manager, 9, { ...validUpdate, ownerEmployeeId: 51, safeEmployeeId: 52, executionEmployeeId: 53 });
      expect(repo.closeCustodian.mock.calls.map(([, type]) => type)).toEqual(["OWNER", "SAFE_CUSTODIAN", "EXECUTION_CUSTODIAN"]);
      expect(repo.insertCustodian.mock.calls.map(([row]) => [row.custodianType, row.employeeId])).toEqual([["OWNER", 51], ["SAFE_CUSTODIAN", 52], ["EXECUTION_CUSTODIAN", 53]]);
    });

    it("the day a custodian changes is the campus date", async () => {
      vi.setSystemTime(new Date("2026-11-19T20:00:00Z")); // 01:30 on the 20th at the campus
      await documentService.update(manager, 9, { ...validUpdate, ownerEmployeeId: 44 });
      expect(repo.closeCustodian).toHaveBeenCalledWith(9, "OWNER", "2026-11-20", TX);
      expect(repo.insertCustodian).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: "2026-11-20" }), TX);
    });

    it("a new custodian must be an active employee", async () => {
      employeeService.describe.mockImplementation(async (_actor, ids) => new Map(ids.map(Number).map((id) => [id, person(id, { active: id !== 44 })])));
      await expect(documentService.update(manager, 9, { ...validUpdate, ownerEmployeeId: 44 })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Each custodian must be an active employee." });
      noWrites();
    });

    it("a failure after the old row was closed is thrown out of the transaction, with no audit row", async () => {
      repo.insertCustodian.mockRejectedValue(new Error("connection lost"));
      await expect(documentService.update(manager, 9, { ...validUpdate, ownerEmployeeId: 44 })).rejects.toThrow("connection lost");
      expect(repo.closeCustodian).toHaveBeenCalledTimes(1);
      expect(auditService.record).not.toHaveBeenCalled();
    });
  });
});

describe("documentService.addVersion", () => {
  it("locks the document, adds version current + 1 with its files, moves the current version and audits, in one transaction", async () => {
    // The row read before the transaction says 1; the locked row is the truth (someone else added two meanwhile).
    repo.lockDocument.mockResolvedValue({ id: 9, current_version_no: "3" });
    await expect(documentService.addVersion(manager, 9, validVersion)).resolves.toEqual({ versionNo: 4 });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.lockDocument).toHaveBeenCalledWith(9, TX);
    expect(repo.insertVersion).toHaveBeenCalledWith({ documentId: 9, versionNo: 4, versionDate: TODAY, changeNote: "Renewed for 2027", uploadedBy: manager.id }, TX);
    expect(fileService.claim).toHaveBeenCalledWith(manager, TX, [201], {
      fromPurpose: "DOCUMENT", purpose: "DOCUMENT", sensitivity: "NORMAL", source: { module: "document_versions", id: 77 },
    });
    expect(repo.insertVersionFiles).toHaveBeenCalledWith(77, [201], TX);
    expect(repo.setCurrentVersion).toHaveBeenCalledWith(9, 4, manager.id, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "documents",
        entityId: 9,
        actorUserId: manager.id,
        campusId: 1,
        summary: "Document DOC-2026-000007: version 4 added with 1 file",
        newValues: { versionNo: 4, files: 1, changeNote: "Renewed for 2027" },
      }),
      TX,
    );
  });

  it("takes the lock before anything is written", async () => {
    await documentService.addVersion(manager, 9, validVersion);
    const order = [repo.lockDocument, repo.insertVersion, fileService.claim, repo.insertVersionFiles, repo.setCurrentVersion, auditService.record].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("needs a change note and at least one file (validation), before the document is read", async () => {
    await expect(documentService.addVersion(manager, 9, { ...validVersion, changeNote: "  " })).rejects.toMatchObject({ name: "ZodError" });
    await expect(documentService.addVersion(manager, 9, { ...validVersion, fileIds: [] })).rejects.toMatchObject({ name: "ZodError" });
    await expect(documentService.addVersion(manager, 9, { changeNote: "x" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getDocument).not.toHaveBeenCalled();
    noWrites();
  });

  it("is DOCUMENT_NOT_FOUND (404) for a missing document or one of another campus", async () => {
    repo.getDocument.mockResolvedValue(null);
    await expect(documentService.addVersion(manager, 99, validVersion)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    repo.getDocument.mockResolvedValue(doc({ campus_id: 2 }));
    await expect(documentService.addVersion(manager, 9, validVersion)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    noWrites();
  });

  it("an archived document is refused until it is restored", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_archived: 1 }));
    await expect(documentService.addVersion(manager, 9, validVersion)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "Restore the document before adding a version." });
    expect(repo.lockDocument).not.toHaveBeenCalled();
    noWrites();
  });

  it("a version date in the future is refused; today and earlier are accepted", async () => {
    await expect(documentService.addVersion(manager, 9, { ...validVersion, versionDate: "2026-11-20" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: "The version date cannot be in the future.",
    });
    noWrites();
    await expect(documentService.addVersion(manager, 9, { ...validVersion, versionDate: TODAY })).resolves.toEqual({ versionNo: 2 });
    await documentService.addVersion(manager, 9, { ...validVersion, versionDate: "2026-06-01" });
    expect(repo.insertVersion).toHaveBeenLastCalledWith(expect.objectContaining({ versionDate: "2026-06-01" }), TX);
  });

  it('"the future" is judged on the campus calendar', async () => {
    vi.setSystemTime(new Date("2026-11-19T20:00:00Z")); // already the 20th at the campus
    await expect(documentService.addVersion(manager, 9, { ...validVersion, versionDate: "2026-11-20" })).resolves.toEqual({ versionNo: 2 });
    expect(repo.insertVersion).toHaveBeenCalledWith(expect.objectContaining({ versionDate: "2026-11-20" }), TX);
    await expect(documentService.addVersion(manager, 9, { ...validVersion, versionDate: "2026-11-21" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("a secure document needs the secure right, and its new files are claimed secure and view-only", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
    await expect(documentService.addVersion(clerk, 9, validVersion)).rejects.toMatchObject({ code: "FORBIDDEN", message: "You need the secure-document right for this." });
    noWrites();
    await documentService.addVersion(manager, 9, validVersion);
    expect(fileService.claim).toHaveBeenCalledWith(manager, TX, [201], {
      fromPurpose: "DOCUMENT", purpose: "DOCUMENT_SECURE", sensitivity: "VIEW_ONLY", source: { module: "document_versions", id: 77 },
    });
  });

  it("several files read as 'files' in the audit summary", async () => {
    await documentService.addVersion(manager, 9, { ...validVersion, fileIds: [201, 202, 203] });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Document DOC-2026-000007: version 2 added with 3 files" }), TX);
  });

  it("a file that cannot be claimed is thrown out of the transaction: the current version does not move and nothing is audited", async () => {
    fileService.claim.mockRejectedValue(new Error("One of the files is no longer available."));
    await expect(documentService.addVersion(manager, 9, validVersion)).rejects.toThrow("no longer available");
    expect(repo.insertVersionFiles).not.toHaveBeenCalled();
    expect(repo.setCurrentVersion).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("documentService.setArchived", () => {
  it("archives a document and the audit row says so, in one transaction", async () => {
    await expect(documentService.setArchived(manager, 9, true)).resolves.toBeUndefined();
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.setArchived).toHaveBeenCalledWith(9, true, manager.id, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "documents", entityId: 9, actorUserId: manager.id, campusId: 1, summary: "Document DOC-2026-000007 archived" }),
      TX,
    );
  });

  it("restores an archived document and the audit row says so", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_archived: 1 }));
    await documentService.setArchived(manager, 9, false);
    expect(repo.setArchived).toHaveBeenCalledWith(9, false, manager.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Document DOC-2026-000007 restored" }), TX);
  });

  it("does nothing, and audits nothing, when the document is already in that state", async () => {
    await documentService.setArchived(manager, 9, false); // not archived, asked to restore
    repo.getDocument.mockResolvedValue(doc({ is_archived: "1" }));
    await documentService.setArchived(manager, 9, true); // archived, asked to archive
    expect(withTransaction).not.toHaveBeenCalled();
    noWrites();
  });

  it("the status of the document is not looked at: an approved document can be archived too", async () => {
    repo.getDocument.mockResolvedValue(doc({ status: "APPROVED" }));
    await documentService.setArchived(manager, 9, true);
    expect(repo.setArchived).toHaveBeenCalledWith(9, true, manager.id, TX);
  });

  it("is DOCUMENT_NOT_FOUND (404) for a missing document or one of another campus", async () => {
    repo.getDocument.mockResolvedValue(null);
    await expect(documentService.setArchived(manager, 99, true)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    repo.getDocument.mockResolvedValue(doc({ campus_id: 2 }));
    await expect(documentService.setArchived(manager, 9, true)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND", status: 404 });
    noWrites();
  });

  it("a secure document needs the secure right", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
    await expect(documentService.setArchived(clerk, 9, true)).rejects.toMatchObject({ code: "FORBIDDEN", message: "You need the secure-document right for this." });
    noWrites();
    await expect(documentService.setArchived(manager, 9, true)).resolves.toBeUndefined();
  });

  it("a failing audit write is thrown out of the transaction", async () => {
    auditService.record.mockRejectedValueOnce(new Error("audit down"));
    await expect(documentService.setArchived(manager, 9, true)).rejects.toThrow("audit down");
  });
});

// ---- approval: a draft is approved directly (there is no review step) ----
describe("documentService approval rules", () => {
  it("approves a draft in one transaction and audits it", async () => {
    const result = await documentService.approve(manager, 9);
    expect(result).toEqual({ id: 9, status: "APPROVED" });
    expect(repo.approveDraft).toHaveBeenCalledWith(9, manager.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityId: 9, summary: expect.stringContaining("approved") }), TX);
  });

  it("needs the edit right to approve", async () => {
    const viewer = makeActor({ permissions: ["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.VIEW"] });
    await expect(documentService.approve(viewer, 9)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.approveDraft).not.toHaveBeenCalled();
  });

  it.each(["APPROVED", "REJECTED"])("refuses to approve a document that is %s", async (status) => {
    repo.getDocument.mockResolvedValue(doc({ status }));
    await expect(documentService.approve(manager, 9)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.approveDraft).not.toHaveBeenCalled();
  });

  it("refuses to approve an archived document", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_archived: 1 }));
    await expect(documentService.approve(manager, 9)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses when the row was changed between the first read and the lock, or the update touched no row", async () => {
    repo.lockDocument.mockResolvedValue({ id: 9, current_version_no: 1, status: "APPROVED" });
    await expect(documentService.approve(manager, 9)).rejects.toMatchObject({ code: "CONFLICT" });
    repo.lockDocument.mockResolvedValue({ id: 9, current_version_no: 1, status: "DRAFT" });
    repo.approveDraft.mockResolvedValue(0);
    await expect(documentService.approve(manager, 9)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses to approve a secure document without the secure right", async () => {
    repo.getDocument.mockResolvedValue(doc({ is_secure: 1 }));
    await expect(documentService.approve(clerk, 9)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(["APPROVED", "REJECTED"])("a new version of a %s document makes it a draft again", async (status) => {
    repo.getDocument.mockResolvedValue(doc({ status }));
    repo.lockDocument.mockResolvedValue({ id: 9, current_version_no: 1, status });
    await documentService.addVersion(manager, 9, validVersion);
    expect(repo.reopenAsDraft).toHaveBeenCalledWith(9, manager.id, TX);
  });

  it("a new version of a draft leaves its status alone", async () => {
    await documentService.addVersion(manager, 9, validVersion);
    expect(repo.reopenAsDraft).not.toHaveBeenCalled();
  });
});
