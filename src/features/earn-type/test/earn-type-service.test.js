import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/earn-type/repositories/earnTypeRepository", () => ({
  listRows: vi.fn(),
  listActive: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  findByName: vi.fn(),
  countHeads: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/earn-type/repositories/earnTypeRepository");
const { auditService } = await import("@/services/auditService");
const { earnTypeService } = await import("@/features/earn-type/services/earnTypeService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, name: "Earnings", kind: "EARNING", is_active: 1, ...patch });
const input = { name: "Allowances", kind: "EARNING" };
const manager = makeActor({ permissions: ["HR.EARNTYPE.ACCESS", "HR.EARNTYPE.VIEW", "HR.EARNTYPE.ADD", "HR.EARNTYPE.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.listActive.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.findByName.mockResolvedValue(null);
  repo.countHeads.mockResolvedValue(0);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
});

authorizationCases({ name: "earnTypeService.list", right: "HR.EARNTYPE.VIEW", call: (a) => earnTypeService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "earnTypeService.get (row 40)", right: "HR.EARNTYPE.VIEW", call: (a) => earnTypeService.get(a, 40), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "earnTypeService.create", right: "HR.EARNTYPE.ADD", call: (a) => earnTypeService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({
  name: "earnTypeService.update (row 40)",
  right: "HR.EARNTYPE.EDIT",
  call: (a) => earnTypeService.update(a, 40, { ...input, name: "Earnings", isActive: true }),
  untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
});

describe("earnTypeService.create", () => {
  it("creates in one transaction with one audit event", async () => {
    await expect(earnTypeService.create(manager, input)).resolves.toEqual({ id: 41, name: "Allowances" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ name: "Allowances", kind: "EARNING", campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "earn_types", entityId: 41 }), TX);
  });

  it("refuses a duplicate name and turns a duplicate-key error into a conflict", async () => {
    repo.findByName.mockResolvedValue({ id: 3 });
    await expect(earnTypeService.create(manager, input)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByName.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(earnTypeService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects a missing kind before touching anything", async () => {
    await expect(earnTypeService.create(manager, { name: "Allowances" })).rejects.toBeTruthy();
    expect(repo.findByName).not.toHaveBeenCalled();
  });
});

describe("earnTypeService.update", () => {
  const update = (patch = {}) => earnTypeService.update(manager, 40, { ...input, name: "Earnings", isActive: true, ...patch });

  it("updates and audits old and new values, with the row locked inside the transaction", async () => {
    await update({ name: "Earnings (monthly)" });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(40, expect.objectContaining({ name: "Earnings (monthly)", updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityType: "earn_types", entityId: 40, oldValues: expect.objectContaining({ name: "Earnings" }) }), TX);
  });

  it("refuses to change the kind once pay heads use the earn type, and allows it while none do", async () => {
    repo.countHeads.mockResolvedValue(4);
    await expect(update({ kind: "DEDUCTION" })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("kind") });
    expect(repo.countHeads).toHaveBeenCalledWith(40, {}, TX); // counted on the same connection as the lock
    expect(repo.updateRow).not.toHaveBeenCalled();
    repo.countHeads.mockResolvedValue(0);
    await expect(update({ kind: "DEDUCTION" })).resolves.toBeUndefined();
  });

  it("refuses to deactivate an earn type that has ACTIVE pay heads", async () => {
    repo.countHeads.mockImplementation(async (id, { onlyActive } = {}) => (onlyActive ? 2 : 9));
    await expect(update({ isActive: false })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Active pay heads") });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("refuses a rename to a name another earn type has", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(update({ name: "Deductions" })).rejects.toMatchObject({ status: 409 });
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(update()).rejects.toMatchObject({ code: "EARN_TYPE_NOT_FOUND", status: 404 });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(update()).rejects.toMatchObject({ code: "EARN_TYPE_NOT_FOUND" });
  });
});

describe("earnTypeService.listActive", () => {
  it("returns the active earn types of the campus", async () => {
    await earnTypeService.listActive(manager);
    expect(repo.listActive).toHaveBeenCalledWith(1);
  });
});
