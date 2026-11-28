import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/pay-head/repositories/payHeadRepository", () => ({
  listRows: vi.fn(),
  listActive: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  findByName: vi.fn(),
  getEarnType: vi.fn(),
  countLines: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/pay-head/repositories/payHeadRepository");
const { auditService } = await import("@/services/auditService");
const { payHeadService } = await import("@/features/pay-head/services/payHeadService");

const EARNING_TYPE = { id: 2, campus_id: 1, kind: "EARNING", is_active: 1 };
const DEDUCTION_TYPE = { id: 3, campus_id: 1, kind: "DEDUCTION", is_active: 1 };
const row = (patch = {}) => ({
  id: 40, campus_id: 1, earn_type_id: 2, earn_type_name: "Earnings", kind: "EARNING", name: "HRA", nature: "FIXED",
  is_code_wage: 0, in_pf_wages: 0, in_esi_wages: 1, in_pt_base: 0, in_lwf_base: 0, in_tds_taxable: 1, in_bonus_base: 0, in_gratuity_base: 0, is_active: 1, ...patch,
});
const input = { name: "Conveyance", earnTypeId: 2, nature: "FIXED", isCodeWage: false, inPfWages: false, inEsiWages: true, inPtBase: false, inLwfBase: false, inTdsTaxable: true, inBonusBase: false, inGratuityBase: false };
const manager = makeActor({ permissions: ["HR.PAYHEAD.ACCESS", "HR.PAYHEAD.VIEW", "HR.PAYHEAD.ADD", "HR.PAYHEAD.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.listActive.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.findByName.mockResolvedValue(null);
  repo.getEarnType.mockImplementation(async (id) => (Number(id) === 3 ? DEDUCTION_TYPE : EARNING_TYPE));
  repo.countLines.mockResolvedValue(0);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
});

authorizationCases({ name: "payHeadService.list", right: "HR.PAYHEAD.VIEW", call: (a) => payHeadService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "payHeadService.get (row 40)", right: "HR.PAYHEAD.VIEW", call: (a) => payHeadService.get(a, 40), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "payHeadService.create", right: "HR.PAYHEAD.ADD", call: (a) => payHeadService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({
  name: "payHeadService.update (row 40)",
  right: "HR.PAYHEAD.EDIT",
  call: (a) => payHeadService.update(a, 40, { ...input, name: "HRA", isActive: true }),
  untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
});

describe("payHeadService.create", () => {
  it("creates in one transaction with one audit event", async () => {
    await expect(payHeadService.create(manager, input)).resolves.toEqual({ id: 41, name: "Conveyance" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ name: "Conveyance", earnTypeId: 2, inEsiWages: true, inTdsTaxable: true, campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "pay_heads", entityId: 41 }), TX);
  });

  it("stores every treatment flag as 0 for a head under a Deduction earn type, even if some were sent", async () => {
    await payHeadService.create(manager, { ...input, name: "Hostel fee", earnTypeId: 3, isCodeWage: true, inPfWages: true });
    const stored = repo.insertRow.mock.calls[0][0];
    for (const key of ["isCodeWage", "inPfWages", "inEsiWages", "inPtBase", "inLwfBase", "inTdsTaxable", "inBonusBase", "inGratuityBase"]) expect(stored[key], key).toBe(false);
  });

  it("needs an active earn type of the actor's campus", async () => {
    repo.getEarnType.mockResolvedValueOnce({ ...EARNING_TYPE, is_active: 0 });
    await expect(payHeadService.create(manager, input)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringContaining("earn type") });
    repo.getEarnType.mockResolvedValueOnce({ ...EARNING_TYPE, campus_id: 2 });
    await expect(payHeadService.create(manager, input)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getEarnType.mockResolvedValueOnce(null);
    await expect(payHeadService.create(manager, input)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("refuses a duplicate name and turns a duplicate-key error into a conflict", async () => {
    repo.findByName.mockResolvedValue({ id: 3 });
    await expect(payHeadService.create(manager, input)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByName.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(payHeadService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });
});

describe("payHeadService.update", () => {
  const update = (patch = {}) => payHeadService.update(manager, 40, { ...input, name: "HRA", isActive: true, ...patch });

  it("updates and audits old and new values, with the row locked inside the transaction", async () => {
    await update({ inPfWages: true });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(40, TX);
    expect(repo.updateRow).toHaveBeenCalledWith(40, expect.objectContaining({ inPfWages: true, updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityType: "pay_heads", entityId: 40, oldValues: expect.objectContaining({ inPfWages: false, inEsiWages: true }) }), TX);
  });

  it("refuses to move a head that has pay lines to an earn type of the other kind, and allows a move to the same kind", async () => {
    repo.countLines.mockResolvedValue(6);
    await expect(update({ earnTypeId: 3 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("other kind") });
    expect(repo.countLines).toHaveBeenCalledWith(40, TX);
    expect(repo.updateRow).not.toHaveBeenCalled();
    repo.getEarnType.mockResolvedValueOnce({ ...EARNING_TYPE, id: 9 });
    await expect(update({ earnTypeId: 9 })).resolves.toBeUndefined();
  });

  it("allows a move to the other kind while the head has no pay lines, and clears its flags", async () => {
    await update({ earnTypeId: 3 });
    const stored = repo.updateRow.mock.calls[0][1];
    expect(stored.earnTypeId).toBe(3);
    expect(stored.inEsiWages).toBe(false);
    expect(stored.inTdsTaxable).toBe(false);
  });

  it("lets a head under a deactivated earn type be saved, but not moved to one", async () => {
    repo.getEarnType.mockResolvedValue({ ...EARNING_TYPE, is_active: 0 });
    await expect(update()).resolves.toBeUndefined();
    await expect(update({ earnTypeId: 9 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a rename to a name another head has", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(update({ name: "Basic" })).rejects.toMatchObject({ status: 409 });
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(update()).rejects.toMatchObject({ code: "PAY_HEAD_NOT_FOUND", status: 404 });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(update()).rejects.toMatchObject({ code: "PAY_HEAD_NOT_FOUND" });
  });
});

describe("payHeadService.findActive / listActive", () => {
  it("returns an active head of the campus, and null for an inactive one, another campus or none", async () => {
    await expect(payHeadService.findActive(manager, 40)).resolves.toMatchObject({ id: 40 });
    repo.getRow.mockResolvedValueOnce(row({ is_active: 0 }));
    await expect(payHeadService.findActive(manager, 40)).resolves.toBeNull();
    repo.getRow.mockResolvedValueOnce(row({ campus_id: 2 }));
    await expect(payHeadService.findActive(manager, 40)).resolves.toBeNull();
    repo.getRow.mockResolvedValueOnce(null);
    await expect(payHeadService.findActive(manager, 41)).resolves.toBeNull();
  });

  it("lists the active heads of the campus", async () => {
    await payHeadService.listActive(manager);
    expect(repo.listActive).toHaveBeenCalledWith(1);
  });
});
