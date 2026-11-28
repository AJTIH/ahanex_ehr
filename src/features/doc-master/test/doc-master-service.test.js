import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doc-master/repositories/docMasterRepository", () => ({
  listRows: vi.fn(),
  getRow: vi.fn(),
  findByCode: vi.fn(),
  findByName: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/doc-master/repositories/docMasterRepository");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { DOC_MASTERS } = await import("@/features/doc-master/constants/doc-masters");
const { docMasterService } = await import("@/features/doc-master/services/docMasterService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, code: "ACADEMIC", name: "Academic", flag: 1, is_active: 1, ...patch });
const master = (key) => expect.objectContaining({ key, table: DOC_MASTERS[key].table });

const RIGHTS = ["ACCESS", "VIEW", "ADD", "EDIT"];
const manager = makeActor({ permissions: Object.values(DOC_MASTERS).flatMap((m) => RIGHTS.map((right) => `${m.permission}.${right}`)) });
const validCreate = { code: "NEW", name: "New one", flag: true };
const validUpdate = { code: "ACADEMIC", name: "Academic", flag: true, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.findByCode.mockResolvedValue(null);
  repo.findByName.mockResolvedValue(null);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
});

// Every one of the three lists is guarded by its own rights: DOC.ENTITY.*, DOC.STREAM.*, DOC.GROUP.*.
for (const { key, permission } of Object.values(DOC_MASTERS)) {
  authorizationCases({
    name: `docMasterService.list (${key})`,
    right: `${permission}.VIEW`,
    call: (actor) => docMasterService.list(actor, key),
    untouched: () => expect(repo.listRows).not.toHaveBeenCalled(),
  });

  authorizationCases({
    name: `docMasterService.get (${key}, row 40)`,
    right: `${permission}.VIEW`,
    call: (actor) => docMasterService.get(actor, key, 40),
    untouched: () => expect(repo.getRow).not.toHaveBeenCalled(),
  });

  authorizationCases({
    name: `docMasterService.create (${key})`,
    right: `${permission}.ADD`,
    call: (actor) => docMasterService.create(actor, key, validCreate),
    untouched: () => expect(repo.insertRow).not.toHaveBeenCalled(),
  });

  authorizationCases({
    name: `docMasterService.update (${key}, row 40)`,
    right: `${permission}.EDIT`,
    call: (actor) => docMasterService.update(actor, key, 40, validUpdate),
    untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
  });
}

describe("docMasterService rights do not cross between the lists", () => {
  it("the stream rights open neither the groups nor the trusts and companies", async () => {
    const streamsOnly = makeActor({ permissions: RIGHTS.map((right) => `DOC.STREAM.${right}`) });
    for (const key of ["groups", "legal-entities"]) {
      await expect(docMasterService.list(streamsOnly, key)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(docMasterService.get(streamsOnly, key, 40)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(docMasterService.create(streamsOnly, key, validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(docMasterService.update(streamsOnly, key, 40, validUpdate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(repo.listRows).not.toHaveBeenCalled();
    expect(repo.getRow).not.toHaveBeenCalled();
    expect(repo.insertRow).not.toHaveBeenCalled();
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("View alone neither adds nor edits, and Access alone does not list", async () => {
    const reader = makeActor({ permissions: ["DOC.STREAM.ACCESS", "DOC.STREAM.VIEW"] });
    await expect(docMasterService.create(reader, "streams", validCreate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docMasterService.update(reader, "streams", 40, validUpdate)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(docMasterService.list(makeActor({ permissions: ["DOC.STREAM.ACCESS"] }), "streams")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertRow).not.toHaveBeenCalled();
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(repo.listRows).not.toHaveBeenCalled();
  });
});

describe("docMasterService with an unknown list name", () => {
  it("is DOC_MASTER_NOT_FOUND for every operation and never reaches the repository", async () => {
    for (const key of ["nonsense", "users", "", undefined, "constructor", "__proto__", "document_streams"]) {
      await expect(docMasterService.list(manager, key)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND", status: 404 });
      await expect(docMasterService.get(manager, key, 40)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND" });
      await expect(docMasterService.create(manager, key, validCreate)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND" });
      await expect(docMasterService.update(manager, key, 40, validUpdate)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND" });
    }
    for (const fn of Object.values(repo)) expect(fn).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

describe("docMasterService.list", () => {
  it("lists only the actor's campus, from the table of the list asked for", async () => {
    expect(await docMasterService.list(manager, "streams")).toEqual([row()]);
    expect(repo.listRows).toHaveBeenCalledWith(master("streams"), 1);
    await docMasterService.list(manager, "legal-entities");
    expect(repo.listRows).toHaveBeenLastCalledWith(master("legal-entities"), 1);
  });
});

describe("docMasterService.get", () => {
  it("returns the row of this campus", async () => {
    expect(await docMasterService.get(manager, "streams", 40)).toEqual(row());
    expect(repo.getRow).toHaveBeenCalledWith(master("streams"), 40);
  });

  it("a missing row, or a row of another campus, is not found", async () => {
    repo.getRow.mockResolvedValue(null);
    await expect(docMasterService.get(manager, "streams", 99)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND", status: 404 });
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(docMasterService.get(manager, "streams", 40)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND" });
  });
});

describe("docMasterService.create", () => {
  it("writes the row and the audit row in the same transaction, and returns id and code", async () => {
    const result = await docMasterService.create(manager, "streams", validCreate);
    expect(result).toEqual({ id: 41, code: "NEW" });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.insertRow).toHaveBeenCalledWith(master("streams"), { code: "NEW", name: "New one", flag: true, campusId: 1, createdBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        eventType: "CREATE",
        entityType: "document_streams",
        entityId: 41,
        summary: "Streams: NEW created",
        newValues: { code: "NEW", name: "New one", flag: true },
      },
      TX,
    );
  });

  it("stores the code trimmed and in upper case, and the name trimmed", async () => {
    await docMasterService.create(manager, "groups", { code: " renewal2 ", name: "  Renewal two ", flag: false });
    expect(repo.findByCode).toHaveBeenCalledWith(master("groups"), 1, "RENEWAL2");
    expect(repo.findByName).toHaveBeenCalledWith(master("groups"), 1, "Renewal two");
    expect(repo.insertRow).toHaveBeenCalledWith(master("groups"), expect.objectContaining({ code: "RENEWAL2", name: "Renewal two", flag: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityType: "document_groups", summary: "Groups: RENEWAL2 created" }), TX);
  });

  it("ignores the flag for trusts and companies, which have none (stored and audited as false)", async () => {
    await docMasterService.create(manager, "legal-entities", { code: "QMT2", name: "Second trust", flag: true });
    expect(repo.insertRow).toHaveBeenCalledWith(master("legal-entities"), expect.objectContaining({ code: "QMT2", flag: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: "legal_entities", summary: "Trusts and companies: QMT2 created", newValues: { code: "QMT2", name: "Second trust", flag: false } }),
      TX,
    );
  });

  it("refuses a code that already exists in this campus (409) and writes nothing", async () => {
    repo.findByCode.mockResolvedValue({ id: 5 });
    await expect(docMasterService.create(manager, "streams", validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "A stream with this code already exists." });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.insertRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a name that already exists in this campus (409) and writes nothing", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(docMasterService.create(manager, "streams", validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "A stream with this name already exists." });
    expect(repo.insertRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("turns a duplicate the database catches (two people saving at once) into a 409", async () => {
    repo.insertRow.mockRejectedValue(Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" }));
    await expect(docMasterService.create(manager, "streams", validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("lets any other database error through unchanged, without an audit row", async () => {
    const boom = new Error("connection lost");
    repo.insertRow.mockRejectedValue(boom);
    await expect(docMasterService.create(manager, "streams", validCreate)).rejects.toBe(boom);
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("fails the whole save when the audit row cannot be written", async () => {
    auditService.record.mockRejectedValueOnce(new Error("audit down"));
    await expect(docMasterService.create(manager, "streams", validCreate)).rejects.toThrow("audit down");
  });

  it("rejects invalid input before touching the database", async () => {
    for (const bad of [{ ...validCreate, code: "A B" }, { ...validCreate, code: "A" }, { ...validCreate, name: " " }, { code: "NEW", name: "No flag" }]) {
      await expect(docMasterService.create(manager, "streams", bad)).rejects.toThrow();
    }
    expect(repo.findByCode).not.toHaveBeenCalled();
    expect(repo.insertRow).not.toHaveBeenCalled();
  });
});

describe("docMasterService.update", () => {
  it("saves and audits in the same transaction, with the old and the new values", async () => {
    await docMasterService.update(manager, "streams", 40, { code: "ACAD", name: "Academics", flag: false, isActive: true });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.updateRow).toHaveBeenCalledWith(master("streams"), 40, { code: "ACAD", name: "Academics", flag: false, isActive: true, updatedBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        eventType: "UPDATE",
        entityType: "document_streams",
        entityId: 40,
        summary: "Streams: ACADEMIC updated",
        oldValues: { code: "ACADEMIC", name: "Academic", flag: true, isActive: true },
        newValues: { code: "ACAD", name: "Academics", flag: false, isActive: true },
      },
      TX,
    );
  });

  it("says deactivated in the audit summary", async () => {
    await docMasterService.update(manager, "streams", 40, { ...validUpdate, isActive: false });
    expect(repo.updateRow).toHaveBeenCalledWith(master("streams"), 40, expect.objectContaining({ isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Streams: ACADEMIC deactivated" }), TX);
  });

  it("says updated when it is activated again or was already inactive", async () => {
    repo.getRow.mockResolvedValue(row({ is_active: 0 }));
    await docMasterService.update(manager, "streams", 40, { ...validUpdate, isActive: true });
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: "Streams: ACADEMIC updated", oldValues: expect.objectContaining({ isActive: false }) }), TX);
    await docMasterService.update(manager, "streams", 40, { ...validUpdate, isActive: false });
    expect(auditService.record).toHaveBeenLastCalledWith(expect.objectContaining({ summary: "Streams: ACADEMIC updated" }), TX);
  });

  it("takes the id as the text a URL gives and audits it as a number", async () => {
    await docMasterService.update(manager, "streams", "40", validUpdate);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityId: 40 }), TX);
  });

  it("ignores the flag for trusts and companies (stored false)", async () => {
    repo.getRow.mockResolvedValue(row({ code: "QMT", name: "Quilon Medical Trust", flag: 0 }));
    await docMasterService.update(manager, "legal-entities", 40, { code: "QMT", name: "Quilon Medical Trust", flag: true, isActive: true });
    expect(repo.updateRow).toHaveBeenCalledWith(master("legal-entities"), 40, expect.objectContaining({ flag: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: "legal_entities", oldValues: expect.objectContaining({ flag: false }), newValues: expect.objectContaining({ flag: false }) }),
      TX,
    );
  });

  it("refuses a code another row already has", async () => {
    repo.findByCode.mockResolvedValue({ id: 5 });
    await expect(docMasterService.update(manager, "streams", 40, { ...validUpdate, code: "TAKEN" })).rejects.toMatchObject({ status: 409, message: "A stream with this code already exists." });
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a name another row already has", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(docMasterService.update(manager, "streams", 40, { ...validUpdate, name: "Taken" })).rejects.toMatchObject({ status: 409, message: "A stream with this name already exists." });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("its own code and name never count as a duplicate", async () => {
    repo.findByCode.mockResolvedValue({ id: 40 });
    repo.findByName.mockResolvedValue({ id: "40" });
    await docMasterService.update(manager, "streams", "40", { ...validUpdate, name: "Academic studies" });
    expect(repo.updateRow).toHaveBeenCalled();
  });

  it("does not look for duplicates when neither the code nor the name changed", async () => {
    repo.findByCode.mockResolvedValue({ id: 5 });
    repo.findByName.mockResolvedValue({ id: 5 });
    await docMasterService.update(manager, "streams", 40, { ...validUpdate, flag: false, isActive: false });
    expect(repo.findByCode).not.toHaveBeenCalled();
    expect(repo.findByName).not.toHaveBeenCalled();
    expect(repo.updateRow).toHaveBeenCalled();
  });

  it("turns a duplicate the database catches into a 409", async () => {
    repo.updateRow.mockRejectedValue(Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" }));
    await expect(docMasterService.update(manager, "streams", 40, { ...validUpdate, code: "RACE" })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a missing row, or a row of another campus, is not found and nothing is written", async () => {
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(docMasterService.update(manager, "streams", 40, validUpdate)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND", status: 404 });
    repo.getRow.mockResolvedValue(null);
    await expect(docMasterService.update(manager, "streams", 40, validUpdate)).rejects.toMatchObject({ code: "DOC_MASTER_NOT_FOUND" });
    expect(repo.updateRow).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("rejects a blank name, a bad code or a missing active flag before touching the database", async () => {
    await expect(docMasterService.update(manager, "streams", 40, { ...validUpdate, name: " " })).rejects.toThrow();
    await expect(docMasterService.update(manager, "streams", 40, { ...validUpdate, code: "TOO LONG CODE" })).rejects.toThrow();
    await expect(docMasterService.update(manager, "streams", 40, { code: "ACADEMIC", name: "Academic", flag: true })).rejects.toThrow();
    expect(repo.getRow).not.toHaveBeenCalled();
    expect(repo.updateRow).not.toHaveBeenCalled();
  });
});
