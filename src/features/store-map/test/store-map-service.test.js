import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/store-map/repositories/storeMapRepository", () => ({
  listMap: vi.fn(),
  listModuleStores: vi.fn(),
  listDepartmentsForModule: vi.fn(),
  deleteModuleRows: vi.fn(),
  insertRow: vi.fn(),
}));

const repo = await import("@/features/store-map/repositories/storeMapRepository");
const { auditService } = await import("@/services/auditService");
const { storeMapService } = await import("@/features/store-map/services/storeMapService");

const editor = makeActor({ permissions: ["INV.STOREMAP.EDIT", "INV.STOREMAP.VIEW"] });
const row = (extra = {}) => ({ id: 1, moduleCode: "PHARMACY", departmentId: 5, departmentName: "Pharmacy", isDefault: true, ...extra });
const moduleStore = (extra = {}) => ({ departmentId: 5, departmentName: "Pharmacy", isDefault: true, usable: true, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listMap.mockResolvedValue([row(), row({ id: 2, departmentId: 6, departmentName: "OP pharmacy", isDefault: false }), row({ id: 3, moduleCode: "PURCHASE", departmentId: 7, isDefault: true })]);
  // PHARMACY has two usable stores (5 default, 6); every other module has none.
  repo.listModuleStores.mockImplementation(async (_campusId, moduleCode) =>
    moduleCode === "PHARMACY"
      ? [moduleStore(), moduleStore({ departmentId: 6, departmentName: "OP pharmacy", isDefault: false })]
      : [],
  );
  repo.listDepartmentsForModule.mockResolvedValue([
    { id: 5, name: "Pharmacy" },
    { id: 6, name: "OP pharmacy" },
  ]);
});

authorizationCases({ name: "storeMapService.list", right: "INV.STOREMAP.VIEW", call: (a) => storeMapService.list(a), untouched: () => expect(repo.listMap).not.toHaveBeenCalled() });
authorizationCases({
  name: "storeMapService.set",
  right: "INV.STOREMAP.EDIT",
  call: (a) => storeMapService.set(a, { moduleCode: "PHARMACY", departmentIds: [5, 6], defaultDepartmentId: 5 }),
  untouched: () => expect(repo.deleteModuleRows).not.toHaveBeenCalled(),
});

describe("storeMapService.resolveDepartment", () => {
  it("returns the module's default department when none is requested", async () => {
    expect(await storeMapService.resolveDepartment(TX, editor, "PHARMACY")).toBe(5);
    expect(repo.listModuleStores).toHaveBeenCalledWith(1, "PHARMACY", TX);
  });

  it("returns the requested department when it is mapped to the module", async () => {
    expect(await storeMapService.resolveDepartment(TX, editor, "PHARMACY", 6)).toBe(6);
  });

  it("rejects a department that is not mapped to the module (400)", async () => {
    await expect(storeMapService.resolveDepartment(TX, editor, "PHARMACY", 7)).rejects.toMatchObject({ status: 400, message: "This store is not mapped to Pharmacy." });
  });

  it("throws 409 when no store is mapped to the module", async () => {
    await expect(storeMapService.resolveDepartment(TX, editor, "IP_MEDICINES")).rejects.toMatchObject({ status: 409, message: "No store is mapped to IP medicines." });
  });

  // The repository reports usable = false when the mapped department is inactive or not a store (d.is_active = 1 AND d.is_store = 1).
  it("refuses (409) a mapped default department that is inactive, and never falls back to another mapped store", async () => {
    repo.listModuleStores.mockResolvedValue([
      moduleStore({ departmentId: 9, departmentName: "Ward store", usable: false }),
      moduleStore({ departmentId: 6, departmentName: "OP pharmacy", isDefault: false }),
    ]);
    await expect(storeMapService.resolveDepartment(TX, editor, "PURCHASE")).rejects.toMatchObject({
      status: 409,
      message: "Ward store is mapped to Purchase but is inactive or no longer a store. Fix the store map first.",
    });
  });

  it("refuses (409) a requested mapped department that is no longer a store", async () => {
    repo.listModuleStores.mockResolvedValue([moduleStore(), moduleStore({ departmentId: 6, departmentName: "OP pharmacy", isDefault: false, usable: false })]);
    await expect(storeMapService.resolveDepartment(TX, editor, "PHARMACY", 6)).rejects.toMatchObject({
      status: 409,
      message: "OP pharmacy is mapped to Pharmacy but is inactive or no longer a store. Fix the store map first.",
    });
  });

  it("still returns an active store that is not a pharmacy for PHARMACY (the Main store row seeded by migration 0146)", async () => {
    repo.listModuleStores.mockResolvedValue([moduleStore({ departmentId: 2, departmentName: "Main store", usable: true })]);
    expect(await storeMapService.resolveDepartment(TX, editor, "PHARMACY")).toBe(2);
    expect(repo.listModuleStores).toHaveBeenCalledWith(1, "PHARMACY", TX);
  });
});

describe("storeMapService.set", () => {
  it("replaces the module's rows and writes one audit row in the same transaction", async () => {
    await storeMapService.set(editor, { moduleCode: "PHARMACY", departmentIds: [5, 6], defaultDepartmentId: 6 });
    expect(repo.listDepartmentsForModule).toHaveBeenCalledWith(1, "PHARMACY");
    expect(repo.deleteModuleRows).toHaveBeenCalledWith(1, "PHARMACY", TX);
    expect(repo.insertRow).toHaveBeenCalledTimes(2);
    expect(repo.insertRow).toHaveBeenCalledWith({ campusId: 1, moduleCode: "PHARMACY", departmentId: 5, isDefault: false, createdBy: 10 }, TX);
    expect(repo.insertRow).toHaveBeenCalledWith({ campusId: 1, moduleCode: "PHARMACY", departmentId: 6, isDefault: true, createdBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: 10, campusId: 1, entityType: "store_module_map", eventType: "UPDATE" }), TX);
  });

  it("refuses a department that is not an eligible pharmacy for PHARMACY, and writes nothing", async () => {
    await expect(storeMapService.set(editor, { moduleCode: "PHARMACY", departmentIds: [5, 8], defaultDepartmentId: 5 })).rejects.toMatchObject({ status: 400 });
    expect(repo.deleteModuleRows).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses an inactive department (not among the active stores), and writes nothing", async () => {
    repo.listDepartmentsForModule.mockResolvedValue([{ id: 5, name: "Pharmacy" }]);
    await expect(storeMapService.set(editor, { moduleCode: "PURCHASE", departmentIds: [5, 6], defaultDepartmentId: 5 })).rejects.toMatchObject({ status: 400 });
    expect(repo.insertRow).not.toHaveBeenCalled();
  });

  it("refuses a default that is not in the chosen list", async () => {
    await expect(storeMapService.set(editor, { moduleCode: "PHARMACY", departmentIds: [5], defaultDepartmentId: 6 })).rejects.toMatchObject({ status: 400 });
    expect(repo.deleteModuleRows).not.toHaveBeenCalled();
  });

  it("refuses an unknown module", async () => {
    await expect(storeMapService.set(editor, { moduleCode: "LAB", departmentIds: [5], defaultDepartmentId: 5 })).rejects.toBeTruthy();
    expect(repo.deleteModuleRows).not.toHaveBeenCalled();
  });

  it("refuses a user without INV.STOREMAP.EDIT (403) before reading anything", async () => {
    const viewer = makeActor({ permissions: ["INV.STOREMAP.VIEW"] });
    await expect(storeMapService.set(viewer, { moduleCode: "PHARMACY", departmentIds: [5], defaultDepartmentId: 5 })).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(repo.listDepartmentsForModule).not.toHaveBeenCalled();
  });
});
