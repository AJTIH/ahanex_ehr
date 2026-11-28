import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employment-category/repositories/employmentCategoryRepository", () => ({
  listRows: vi.fn(),
  getRow: vi.fn(),
  getRowForUpdate: vi.fn(),
  listActiveByStages: vi.fn(),
  findByName: vi.fn(),
  countTerms: vi.fn(),
  insertRow: vi.fn(),
  updateRow: vi.fn(),
}));

const repo = await import("@/features/employment-category/repositories/employmentCategoryRepository");
const { auditService } = await import("@/services/auditService");
const { employmentCategoryService } = await import("@/features/employment-category/services/employmentCategoryService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, name: "Contract", stage: "CONTRACT", term_months: 12, max_total_months: null, has_probation: 1, is_pf_esi_eligible: 1, is_active: 1, ...patch });
const input = { name: "Fixed term pilot", stage: "CONTRACT", termMonths: 12, maxTotalMonths: null, hasProbation: true, isPfEsiEligible: true };
const manager = makeActor({ permissions: ["HR.CATEGORY.ACCESS", "HR.CATEGORY.VIEW", "HR.CATEGORY.ADD", "HR.CATEGORY.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRows.mockResolvedValue([row()]);
  repo.getRow.mockResolvedValue(row());
  repo.getRowForUpdate.mockResolvedValue(row());
  repo.findByName.mockResolvedValue(null);
  repo.countTerms.mockResolvedValue(0);
  repo.insertRow.mockResolvedValue(41);
  repo.updateRow.mockResolvedValue(undefined);
  repo.listActiveByStages.mockResolvedValue([row()]);
});

authorizationCases({ name: "employmentCategoryService.list", right: "HR.CATEGORY.VIEW", call: (a) => employmentCategoryService.list(a), untouched: () => expect(repo.listRows).not.toHaveBeenCalled() });
authorizationCases({ name: "employmentCategoryService.get (row 40)", right: "HR.CATEGORY.VIEW", call: (a) => employmentCategoryService.get(a, 40), untouched: () => expect(repo.getRow).not.toHaveBeenCalled() });
authorizationCases({ name: "employmentCategoryService.create", right: "HR.CATEGORY.ADD", call: (a) => employmentCategoryService.create(a, input), untouched: () => expect(repo.insertRow).not.toHaveBeenCalled() });
authorizationCases({
  name: "employmentCategoryService.update (row 40)",
  right: "HR.CATEGORY.EDIT",
  call: (a) => employmentCategoryService.update(a, 40, { ...input, name: "Contract", isActive: true }),
  untouched: () => expect(repo.updateRow).not.toHaveBeenCalled(),
});

describe("employmentCategoryService.create", () => {
  it("creates in one transaction with one audit event", async () => {
    await expect(employmentCategoryService.create(manager, input)).resolves.toEqual({ id: 41, name: "Fixed term pilot" });
    expect(repo.insertRow).toHaveBeenCalledWith(expect.objectContaining({ name: "Fixed term pilot", stage: "CONTRACT", termMonths: 12, campusId: 1, createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "employment_categories", entityId: 41 }), TX);
  });

  it("refuses a duplicate name and turns a duplicate-key error into a conflict", async () => {
    repo.findByName.mockResolvedValue({ id: 3 });
    await expect(employmentCategoryService.create(manager, input)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertRow).not.toHaveBeenCalled();
    repo.findByName.mockResolvedValue(null);
    repo.insertRow.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(employmentCategoryService.create(manager, input)).rejects.toMatchObject({ status: 409 });
  });

  it("rejects an invalid stage/term combination before touching anything", async () => {
    await expect(employmentCategoryService.create(manager, { ...input, stage: "PERMANENT" })).rejects.toBeTruthy();
    expect(repo.findByName).not.toHaveBeenCalled();
  });
});

describe("employmentCategoryService.update", () => {
  const update = (patch = {}) => employmentCategoryService.update(manager, 40, { ...input, name: "Contract", isActive: true, ...patch });

  it("updates and audits old and new values", async () => {
    await update({ termMonths: 11 });
    expect(repo.getRowForUpdate).toHaveBeenCalledWith(40, TX); // the row is locked inside the transaction
    expect(repo.updateRow).toHaveBeenCalledWith(40, expect.objectContaining({ termMonths: 11, updatedBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityId: 40, oldValues: expect.objectContaining({ termMonths: 12 }) }), TX);
  });

  it("refuses to change the stage once terms use the category, and allows it while none do", async () => {
    repo.countTerms.mockResolvedValue(5);
    await expect(update({ stage: "PERMANENT", termMonths: null })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("stage") });
    expect(repo.countTerms).toHaveBeenCalledWith(40, undefined, TX); // counted on the same connection as the lock
    repo.countTerms.mockResolvedValue(0);
    await expect(update({ stage: "PERMANENT", termMonths: null })).resolves.toBeUndefined();
  });

  it("refuses to change the term length or the total limit once terms use the category", async () => {
    repo.countTerms.mockResolvedValue(3);
    await expect(update({ termMonths: 6 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("term length") });
    repo.getRowForUpdate.mockResolvedValue(row({ stage: "POST_RETIREMENT", term_months: 6, max_total_months: 36 }));
    await expect(employmentCategoryService.update(manager, 40, { ...input, name: "Contract", stage: "POST_RETIREMENT", termMonths: 6, maxTotalMonths: 72, isActive: true })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateRow).not.toHaveBeenCalled();
    repo.countTerms.mockResolvedValue(0);
    await expect(update({ termMonths: 6 })).resolves.toBeUndefined();
  });

  it("refuses to deactivate a category that has ACTIVE terms", async () => {
    repo.countTerms.mockImplementation(async (id, { onlyActive } = {}) => (onlyActive ? 2 : 9));
    await expect(update({ isActive: false })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("still in this category") });
    expect(repo.updateRow).not.toHaveBeenCalled();
  });

  it("refuses a rename to a name another category has", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(update({ name: "Trainee" })).rejects.toMatchObject({ status: 409 });
  });

  it("treats a missing row or a row of another campus as not found", async () => {
    repo.getRowForUpdate.mockResolvedValue(null);
    await expect(update()).rejects.toMatchObject({ code: "EMPLOYMENT_CATEGORY_NOT_FOUND" });
    repo.getRowForUpdate.mockResolvedValue(row({ campus_id: 2 }));
    await expect(update()).rejects.toMatchObject({ code: "EMPLOYMENT_CATEGORY_NOT_FOUND" });
  });
});

describe("employmentCategoryService.listActiveByStages", () => {
  it("returns the active categories of the campus for the given stages", async () => {
    await employmentCategoryService.listActiveByStages(manager, ["CONTRACT"]);
    expect(repo.listActiveByStages).toHaveBeenCalledWith(1, ["CONTRACT"]);
  });
});
