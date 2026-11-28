import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-master/repositories/hrMasterRepository", () => ({
  listRows: vi.fn(),
  getRow: vi.fn(),
  findByName: vi.fn(),
  listParentOptions: vi.fn(),
  countActiveChildren: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/hr-master/repositories/hrMasterRepository");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { HR_MASTERS } = await import("@/features/hr-master/constants/hr-masters");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, name: "Hindu", parent_id: null, parent_name: null, extra: null, is_active: 1, ...patch });
const RIGHTS = ["ACCESS", "VIEW", "ADD", "EDIT"];
const manager = makeActor({ permissions: Object.values(HR_MASTERS).flatMap((m) => RIGHTS.map((right) => `${m.permission}.${right}`)) });
const table = (key) => expect.objectContaining({ key, table: HR_MASTERS[key].table });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.findByName.mockResolvedValue(null);
  repo.listParentOptions.mockResolvedValue([]);
  repo.countActiveChildren.mockResolvedValue(0);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
});

// Every list is guarded by its own rights: HR.<MASTER>.VIEW / ADD / EDIT, campus-wide only.
for (const { key, permission } of Object.values(HR_MASTERS)) {
  authorizationCases({ name: `hrMasterService.list (${key})`, right: `${permission}.VIEW`, call: (actor) => hrMasterService.list(actor, key), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
  authorizationCases({ name: `hrMasterService.get (${key}, row 40)`, right: `${permission}.VIEW`, call: (actor) => hrMasterService.get(actor, key, 40), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
  authorizationCases({
    name: `hrMasterService.create (${key})`,
    right: `${permission}.ADD`,
    // The parent is checked after the right, so any parent id will do for the refused cases.
    call: (actor) => hrMasterService.create(actor, key, { name: "New one", parentId: HR_MASTERS[key].parent ? 5 : null }),
    untouched: () => expect(repo.insertRow).not.toHaveBeenCalled(),
  });
  authorizationCases({
    name: `hrMasterService.update (${key}, row 40)`,
    right: `${permission}.EDIT`,
    call: (actor) => hrMasterService.update(actor, key, 40, { name: "Renamed", parentId: HR_MASTERS[key].parent ? 5 : null, isActive: true }),
    untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
  });
}

describe("hrMasterService.list / get / parentOptions", () => {
  it("lists the rows of the actor's campus", async () => {
    await expect(hrMasterService.list(manager, "religions")).resolves.toEqual([row()]);
    expect(repo.listRows).toHaveBeenCalledWith(table("religions"), 1);
  });

  it("treats an unknown list name as not found and never reaches the repository", async () => {
    for (const key of ["nope", "constructor", "__proto__", "users"]) {
      await expect(hrMasterService.list(manager, key)).rejects.toMatchObject({ code: "HR_MASTER_NOT_FOUND", status: 404 });
    }
    expect(repo.listRows).not.toHaveBeenCalled();
  });

  it("treats a row of another campus as not found", async () => {
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(hrMasterService.get(manager, "religions", 40)).rejects.toMatchObject({ code: "HR_MASTER_NOT_FOUND" });
  });

  it("returns the options of the parent list", async () => {
    repo.listParentOptions.mockResolvedValue([{ id: 5, name: "Kerala", is_active: 1 }]);
    await expect(hrMasterService.parentOptions(manager, "districts")).resolves.toHaveLength(1);
    expect(repo.listParentOptions).toHaveBeenCalledWith(table("districts"), 1);
  });
});

describe("hrMasterService.create", () => {
  it("creates a flat row in one transaction with one audit event", async () => {
    await expect(hrMasterService.create(manager, "religions", { name: "  Sikh " })).resolves.toEqual({ id: 41, name: "Sikh" });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.insertRow).toHaveBeenCalledWith(table("religions"), expect.objectContaining({ name: "Sikh", parentId: null, campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "religions", entityId: 41, actorUserId: 10, campusId: 1 }), TX);
  });

  it("refuses a duplicate name, and allows the same name under another parent", async () => {
    repo.getRow.mockResolvedValue(row({ id: 5, name: "Kerala" }));
    repo.findByName.mockResolvedValueOnce({ id: 7 });
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam", parentId: 5 })).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByName.mockResolvedValue(null);
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam", parentId: 6 })).resolves.toMatchObject({ id: 41 });
    expect(repo.findByName).toHaveBeenLastCalledWith(table("districts"), 1, "Kollam", 6);
  });

  it("turns a duplicate-key error from the database into a conflict", async () => {
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(hrMasterService.create(manager, "religions", { name: "Sikh" })).rejects.toMatchObject({ status: 409 });
  });

  it("needs a parent for a list that has one, and the parent must be in the campus and active", async () => {
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam" })).rejects.toMatchObject({ status: 400 });
    repo.getRow.mockResolvedValue(null);
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam", parentId: 5 })).rejects.toMatchObject({ status: 400 });
    repo.getRow.mockResolvedValue(row({ id: 5, campus_id: 2 }));
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam", parentId: 5 })).rejects.toMatchObject({ status: 400 });
    repo.getRow.mockResolvedValue(row({ id: 5, is_active: 0 }));
    await expect(hrMasterService.create(manager, "districts", { name: "Kollam", parentId: 5 })).rejects.toMatchObject({ status: 400 });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("checks the PIN code of a locality", async () => {
    repo.getRow.mockResolvedValue(row({ id: 5, name: "Kollam" }));
    for (const extra of ["012345", "12345", "1234567", "12A456"]) {
      await expect(hrMasterService.create(manager, "localities", { name: "Edanad", parentId: 5, extra }), extra).rejects.toMatchObject({ status: 400 });
    }
    expect(repo.insertRow).not.toHaveBeenCalled();
    await expect(hrMasterService.create(manager, "localities", { name: "Edanad", parentId: 5, extra: "682001" })).resolves.toMatchObject({ id: 41 });
    expect(repo.insertRow).toHaveBeenCalledWith(table("localities"), expect.objectContaining({ extra: "682001", parentId: 5 }), TX);
  });

  it("ignores an extra value on a list that has none", async () => {
    await hrMasterService.create(manager, "religions", { name: "Sikh", extra: "123456", parentId: 9 });
    expect(repo.insertRow).toHaveBeenCalledWith(table("religions"), expect.objectContaining({ extra: null, parentId: null }), TX);
  });

  it("rejects an invalid name before touching anything", async () => {
    await expect(hrMasterService.create(manager, "religions", { name: "   " })).rejects.toBeTruthy();
    expect(repo.findByName).not.toHaveBeenCalled();
  });
});

describe("hrMasterService.update", () => {
  const stateRow = (patch = {}) => row({ id: 40, name: "Kerala", parent_id: 1, parent_name: "Indian", ...patch });

  it("updates in one transaction and audits the old and new values", async () => {
    repo.getRow.mockResolvedValue(row());
    await hrMasterService.update(manager, "religions", 40, { name: "Hindu religion", isActive: true });
    expect(repo.updateRow).toHaveBeenCalledWith(table("religions"), 40, expect.objectContaining({ name: "Hindu religion", isActive: true, updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityType: "religions", entityId: 40, oldValues: expect.objectContaining({ name: "Hindu" }) }), TX);
  });

  it("does not look for a duplicate when the name and parent are unchanged", async () => {
    await hrMasterService.update(manager, "religions", 40, { name: "Hindu", isActive: false });
    expect(repo.findByName).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Religions: Hindu deactivated" }), TX);
  });

  it("refuses a rename to a name that another row already has", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(hrMasterService.update(manager, "religions", 40, { name: "Muslim", isActive: true })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("refuses to deactivate a state that still has active districts, and allows it once they are gone", async () => {
    repo.getRow.mockImplementation(async (m) => (m.key === "states" ? stateRow() : row({ id: 1, name: "Indian" })));
    repo.countActiveChildren.mockResolvedValue(3);
    await expect(hrMasterService.update(manager, "states", 40, { name: "Kerala", parentId: 1, isActive: false })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("districts") });
    expect(repo.updateRow).not.toHaveBeenCalled();
    repo.countActiveChildren.mockResolvedValue(0);
    await expect(hrMasterService.update(manager, "states", 40, { name: "Kerala", parentId: 1, isActive: false })).resolves.toBeUndefined();
  });

  it("does not count children for a list that has none", async () => {
    await hrMasterService.update(manager, "religions", 40, { name: "Hindu", isActive: false });
    expect(repo.countActiveChildren).not.toHaveBeenCalled();
  });

  it("refuses to move a row under an inactive parent or to switch it back on under one, but allows renaming it there", async () => {
    repo.getRow.mockImplementation(async (m) => (m.key === "districts" ? stateRow({ id: 40, name: "Kollam", parent_id: 5 }) : row({ id: 6, is_active: 0 })));
    await expect(hrMasterService.update(manager, "districts", 40, { name: "Kollam", parentId: 6, isActive: true })).rejects.toMatchObject({ status: 400 }); // moved under an inactive state
    repo.getRow.mockImplementation(async (m) => (m.key === "districts" ? stateRow({ id: 40, name: "Kollam", parent_id: 5, is_active: 0 }) : row({ id: 5, is_active: 0 })));
    await expect(hrMasterService.update(manager, "districts", 40, { name: "Kollam", parentId: 5, isActive: true })).rejects.toMatchObject({ status: 400 }); // switched back on
    await expect(hrMasterService.update(manager, "districts", 40, { name: "Kollam city", parentId: 5, isActive: false })).resolves.toBeUndefined(); // renamed while staying inactive
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRow.mockResolvedValue(null);
    await expect(hrMasterService.update(manager, "religions", 40, { name: "X", isActive: true })).rejects.toMatchObject({ code: "HR_MASTER_NOT_FOUND" });
    repo.getRow.mockResolvedValue(row({ campus_id: 2 }));
    await expect(hrMasterService.update(manager, "religions", 40, { name: "X", isActive: true })).rejects.toMatchObject({ code: "HR_MASTER_NOT_FOUND" });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("lets a locality's PIN code be cleared", async () => {
    repo.getRow.mockImplementation(async (m) => (m.key === "localities" ? row({ id: 40, name: "Edanad", parent_id: 5, extra: "682001" }) : row({ id: 5 })));
    await hrMasterService.update(manager, "localities", 40, { name: "Edanad", parentId: 5, extra: "", isActive: true });
    expect(repo.updateRow).toHaveBeenCalledWith(table("localities"), 40, expect.objectContaining({ extra: null }), TX);
  });
});
