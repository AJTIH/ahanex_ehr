import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn(), listRows: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({
  listCategories: vi.fn(),
  getCategory: vi.fn(),
  findCategoryByCode: vi.fn(),
  findCategoryByName: vi.fn(),
  insertCategory: vi.fn(),
  updateCategory: vi.fn(),
  countActiveProceduresInCategory: vi.fn(),
  countProceduresInCategory: vi.fn(),
  listProcedures: vi.fn(),
  getProcedure: vi.fn(),
  findProcedureByCode: vi.fn(),
  findProcedureByName: vi.fn(),
  insertProcedure: vi.fn(),
  updateProcedure: vi.fn(),
}));

const masters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const repo = await import("@/features/procedure/repositories/procedureRepository");
const { auditService } = await import("@/services/auditService");
const { procedureService } = await import("@/features/procedure/services/procedureService");

const admin = makeActor({
  permissions: ["CLINIC.PROCCAT.VIEW", "CLINIC.PROCCAT.ADD", "CLINIC.PROCCAT.EDIT", "CLINIC.PROCEDURE.VIEW", "CLINIC.PROCEDURE.ADD", "CLINIC.PROCEDURE.EDIT"],
});
const category = { id: 2, campusId: 1, groupId: 1, groupName: "Procedures", code: "CARDIO", name: "Cardiology", isActive: true };
const procedure = { id: 5, campusId: 1, code: "ECG", name: "ECG", groupId: 1, groupName: "Procedures", categoryId: 2, categoryName: "Cardiology", rate: "250.00", minAmount: "200.00", maxAmount: "300.00", isActive: true };
const validProcedure = { code: "ecg", name: "ECG", groupId: 1, categoryId: 2, rate: "250", minAmount: "200", maxAmount: "300" };

beforeEach(() => {
  vi.clearAllMocks();
  masters.getRow.mockResolvedValue({ id: 1, campus_id: 1, is_active: 1 });
  masters.listRows.mockResolvedValue([{ id: 1, name: "Procedures", is_active: 1 }]);
  repo.getCategory.mockResolvedValue(category);
  repo.getProcedure.mockResolvedValue(procedure);
  repo.listCategories.mockResolvedValue([category]);
  repo.findCategoryByCode.mockResolvedValue(null);
  repo.findCategoryByName.mockResolvedValue(null);
  repo.findProcedureByCode.mockResolvedValue(null);
  repo.findProcedureByName.mockResolvedValue(null);
  repo.countActiveProceduresInCategory.mockResolvedValue(0);
  repo.countProceduresInCategory.mockResolvedValue(0);
  repo.insertCategory.mockResolvedValue(21);
  repo.insertProcedure.mockResolvedValue(51);
});

authorizationCases({ name: "createProcedure", right: "CLINIC.PROCEDURE.ADD", call: (a) => procedureService.createProcedure(a, validProcedure), untouched: () => expect(repo.insertProcedure).not.toHaveBeenCalled() });
authorizationCases({ name: "updateProcedure", right: "CLINIC.PROCEDURE.EDIT", call: (a) => procedureService.updateProcedure(a, 5, { ...validProcedure, isActive: true }), untouched: () => expect(repo.updateProcedure).not.toHaveBeenCalled() });
authorizationCases({ name: "createCategory", right: "CLINIC.PROCCAT.ADD", call: (a) => procedureService.createCategory(a, { code: "NURSING", name: "Nursing", groupId: 1 }), untouched: () => expect(repo.insertCategory).not.toHaveBeenCalled() });
authorizationCases({ name: "listProcedures", right: "CLINIC.PROCEDURE.VIEW", call: (a) => procedureService.listProcedures(a), untouched: () => expect(repo.listProcedures).not.toHaveBeenCalled() });

describe("createProcedure", () => {
  it("creates the procedure linked to its group and category and audits it in the same transaction", async () => {
    expect(await procedureService.createProcedure(admin, validProcedure)).toEqual({ id: 51 });
    expect(repo.insertProcedure).toHaveBeenCalledWith(expect.objectContaining({ code: "ECG", groupId: 1, categoryId: 2, rate: "250.00", minAmount: "200.00", maxAmount: "300.00", campusId: 1, createdBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityType: "procedures", entityId: 51 }), TX);
  });

  it("refuses a category that is not in the chosen group, an unknown category and a category in use by none", async () => {
    repo.getCategory.mockResolvedValue({ ...category, groupId: 9 });
    await expect(procedureService.createProcedure(admin, validProcedure)).rejects.toThrow(/does not belong/);
    repo.getCategory.mockResolvedValue({ ...category, campusId: 2 });
    await expect(procedureService.createProcedure(admin, validProcedure)).rejects.toThrow(/exists/);
    repo.getCategory.mockResolvedValue({ ...category, isActive: false });
    await expect(procedureService.createProcedure(admin, validProcedure)).rejects.toThrow(/in use/);
    expect(repo.insertProcedure).not.toHaveBeenCalled();
  });

  it("refuses a duplicate code or a duplicate name in the category with 409", async () => {
    repo.findProcedureByCode.mockResolvedValue(8);
    await expect(procedureService.createProcedure(admin, validProcedure)).rejects.toMatchObject({ status: 409 });
    repo.findProcedureByCode.mockResolvedValue(null);
    repo.findProcedureByName.mockResolvedValue(8);
    await expect(procedureService.createProcedure(admin, validProcedure)).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a rate outside min and max before touching the database", async () => {
    await expect(procedureService.createProcedure(admin, { ...validProcedure, rate: "500" })).rejects.toThrow();
    expect(repo.insertProcedure).not.toHaveBeenCalled();
  });
});

describe("updateProcedure", () => {
  it("changes the rate and the audit row says the rate changed, with the old and the new values", async () => {
    await procedureService.updateProcedure(admin, 5, { ...validProcedure, rate: "260", isActive: true });
    expect(repo.updateProcedure).toHaveBeenCalledWith(5, expect.objectContaining({ rate: "260.00", updatedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Procedure ECG rate changed", oldValues: expect.objectContaining({ rate: "250.00" }), newValues: expect.objectContaining({ rate: "260.00" }) }),
      TX,
    );
  });

  it("treats a procedure of another campus as not found", async () => {
    repo.getProcedure.mockResolvedValue({ ...procedure, campusId: 2 });
    await expect(procedureService.updateProcedure(admin, 5, { ...validProcedure, isActive: true })).rejects.toMatchObject({ code: "PROCEDURE_NOT_FOUND", status: 404 });
  });
});

describe("deactivateProcedure", () => {
  it("deactivates, never deletes, and audits", async () => {
    await procedureService.deactivateProcedure(admin, 5);
    expect(repo.updateProcedure).toHaveBeenCalledWith(5, expect.objectContaining({ isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Procedure ECG deactivated" }), TX);
  });

  it("does nothing for a procedure that is already inactive", async () => {
    repo.getProcedure.mockResolvedValue({ ...procedure, isActive: false });
    await procedureService.deactivateProcedure(admin, 5);
    expect(repo.updateProcedure).not.toHaveBeenCalled();
  });
});

describe("categories", () => {
  it("creates a category under an active group", async () => {
    expect(await procedureService.createCategory(admin, { code: "nursing", name: "Nursing", groupId: 1 })).toEqual({ id: 21 });
    expect(repo.insertCategory).toHaveBeenCalledWith(expect.objectContaining({ code: "NURSING", groupId: 1 }), TX);
  });

  it("refuses an inactive group and a group of another campus", async () => {
    masters.getRow.mockResolvedValue({ id: 1, campus_id: 1, is_active: 0 });
    await expect(procedureService.createCategory(admin, { code: "NURSING", name: "Nursing", groupId: 1 })).rejects.toThrow(/in use/);
    masters.getRow.mockResolvedValue({ id: 1, campus_id: 2, is_active: 1 });
    await expect(procedureService.createCategory(admin, { code: "NURSING", name: "Nursing", groupId: 1 })).rejects.toThrow(/exists/);
  });

  it("will not deactivate a category that still has active procedures", async () => {
    repo.countActiveProceduresInCategory.mockResolvedValue(3);
    await expect(procedureService.deactivateCategory(admin, 2)).rejects.toMatchObject({ status: 409 });
    await expect(procedureService.updateCategory(admin, 2, { code: "CARDIO", name: "Cardiology", groupId: 1, isActive: false })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateCategory).not.toHaveBeenCalled();
  });

  it("will not move a category that has procedures to another group", async () => {
    masters.getRow.mockResolvedValue({ id: 3, campus_id: 1, is_active: 1 });
    repo.countProceduresInCategory.mockResolvedValue(1);
    await expect(procedureService.updateCategory(admin, 2, { code: "CARDIO", name: "Cardiology", groupId: 3, isActive: true })).rejects.toThrow(/cannot move/);
  });
});
