import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/inventory/services/stockService", () => ({ stockService: { departmentHoldsStock: vi.fn(async () => false) } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextCode: vi.fn(async () => "DEP0007") } }));
vi.mock("@/features/department/repositories/departmentRepository", () => ({
  listDepartments: vi.fn(),
  getDepartment: vi.fn(),
  insertDepartment: vi.fn(),
  updateDepartment: vi.fn(),
  countActiveChildren: vi.fn(),
  getParentId: vi.fn(),
  getOrganization: vi.fn(),
  listOrganizations: vi.fn(),
  getUser: vi.fn(),
  listHeadCandidates: vi.fn(),
  isInStoreMap: vi.fn(async () => false),
}));

const repo = await import("@/features/department/repositories/departmentRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { departmentService } = await import("@/features/department/services/departmentService");

const ORG = 3;
const dept = (patch = {}) => ({
  id: 30, organization_id: ORG, campus_id: 1, organization_name: "Dental College", parent_department_id: null, code: "HR", name: "Human Resources",
  description: null, cost_centre: null, head_user_id: null, head_name: null, is_active: 1, ...patch,
});

const manager = makeActor({ permissions: ["DEPARTMENT.ACCESS", "DEPARTMENT.VIEW", "DEPARTMENT.ADD", "DEPARTMENT.EDIT", "USER.VIEW"] });
const noUsers = makeActor({ permissions: ["DEPARTMENT.VIEW", "DEPARTMENT.ADD", "DEPARTMENT.EDIT"] });

const validCreate = { organizationId: ORG, name: "Recruitment", description: "", costCentre: "", parentDepartmentId: null, headUserId: null };
const validUpdate = { name: "Human Resources", description: "", costCentre: "", parentDepartmentId: null, headUserId: null, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 1, code: "TDC", name: "Dental College", is_active: 1 });
  repo.getDepartment.mockResolvedValue(dept());
  repo.insertDepartment.mockResolvedValue(31);
  repo.listDepartments.mockResolvedValue([dept()]);
  repo.listOrganizations.mockResolvedValue([{ id: ORG, campus_id: 1, code: "TDC", name: "Dental College" }]);
  repo.listHeadCandidates.mockResolvedValue([]);
  repo.countActiveChildren.mockResolvedValue(0);
  repo.getParentId.mockResolvedValue(null);
  repo.getUser.mockResolvedValue({ id: 7, display_name: "Asha", status: "ACTIVE" });
});

authorizationCases({
  name: "departmentService.get (department 30 in organization 3)",
  right: "DEPARTMENT.VIEW",
  call: (actor) => departmentService.get(actor, 30),
  untouched: () => expect(repo.getDepartment).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "departmentService.create (into organization 3)",
  right: "DEPARTMENT.ADD",
  call: (actor) => departmentService.create(actor, validCreate),
  untouched: () => expect(repo.insertDepartment).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "departmentService.update (department 30 in organization 3)",
  right: "DEPARTMENT.EDIT",
  call: (actor) => departmentService.update(actor, 30, validUpdate),
  untouched: () => expect(repo.updateDepartment).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [30] }, notAllowed: { departmentIds: [99] } },
});

describe("departmentService.list", () => {
  it("needs the View right somewhere", async () => {
    await expect(departmentService.list(makeActor({ permissions: ["DEPARTMENT.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listDepartments).not.toHaveBeenCalled();
  });

  it("a campus-wide right lists everything", async () => {
    await departmentService.list(manager);
    expect(repo.listDepartments).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
  });

  it("a scoped right limits the list in SQL, not afterwards", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "DEPARTMENT.VIEW": { organizationIds: [3], departmentIds: [41] } } });
    await departmentService.list(scoped);
    const [where] = repo.listDepartments.mock.calls[0];
    expect(where.sql).toContain("d.organization_id IN (?)");
    expect(where.sql).toContain("d.id IN (?)");
    expect(where.params).toEqual([3, 41]);
  });
});

describe("campus binding", () => {
  it("a department of another campus is not found, for get and update, even with a campus-wide right", async () => {
    repo.getDepartment.mockResolvedValue(dept({ campus_id: 2 }));
    await expect(departmentService.get(manager, 30)).rejects.toMatchObject({ code: "DEPARTMENT_NOT_FOUND" });
    await expect(departmentService.update(manager, 30, validUpdate)).rejects.toMatchObject({ code: "DEPARTMENT_NOT_FOUND" });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });

  it("the lists are asked for the actor's campus only", async () => {
    await departmentService.formOptions(manager);
    expect(repo.listOrganizations).toHaveBeenCalledWith(1);
    expect(repo.listDepartments).toHaveBeenCalledWith(expect.anything(), 1);
  });

  it("a department-scoped editor cannot attach a department under a parent outside their scope", async () => {
    const editor = makeActor({ permissions: [], scoped: { "DEPARTMENT.EDIT": { departmentIds: [30] }, "DEPARTMENT.VIEW": { departmentIds: [30] } } });
    repo.getDepartment.mockImplementation(async (id) => dept({ id: Number(id) }));
    await expect(departmentService.update(editor, 30, { ...validUpdate, parentDepartmentId: 77 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });
});

describe("departmentService.create", () => {
  it("creates the department and an audit row in one transaction", async () => {
    await expect(departmentService.create(manager, validCreate)).resolves.toEqual({ id: 31, code: "DEP0007" });
    expect(sequenceService.nextCode).toHaveBeenCalledWith(TX, { campusId: manager.activeCampusId, documentType: "DEPARTMENT", prefix: "DEP" });
    expect(repo.insertDepartment).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, code: "DEP0007", name: "Recruitment", description: null, costCentre: null, createdBy: manager.id }),
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "departments", entityId: 31, actorUserId: manager.id }),
      TX,
    );
  });

  it("validates the name", async () => {
    await expect(departmentService.create(manager, { ...validCreate, name: " " })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.insertDepartment).not.toHaveBeenCalled();
  });

  it("refuses an organization of another campus, or an inactive one", async () => {
    repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 2, is_active: 1 });
    await expect(departmentService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 1, is_active: 0 });
    await expect(departmentService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("the parent must be in the same organization and active", async () => {
    repo.getDepartment.mockResolvedValue(dept({ id: 5, organization_id: 8 }));
    await expect(departmentService.create(manager, { ...validCreate, parentDepartmentId: 5 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getDepartment.mockResolvedValue(dept({ id: 5, is_active: 0 }));
    await expect(departmentService.create(manager, { ...validCreate, parentDepartmentId: 5 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getDepartment.mockResolvedValue(dept({ id: 5 }));
    await expect(departmentService.create(manager, { ...validCreate, parentDepartmentId: 5 })).resolves.toMatchObject({ id: 31 });
  });

  it("naming a head needs the right to view users, and the head must be active", async () => {
    await expect(departmentService.create(noUsers, { ...validCreate, headUserId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    repo.getUser.mockResolvedValue({ id: 7, status: "DISABLED" });
    await expect(departmentService.create(manager, { ...validCreate, headUserId: 7 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("turns a duplicate code into a 409", async () => {
    repo.insertDepartment.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(departmentService.create(manager, validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });
});

describe("store and pharmacy departments", () => {
  it("saves the Store and Pharmacy switches and audits them", async () => {
    await departmentService.update(manager, 30, { ...validUpdate, isStore: true, isPharmacy: true });
    expect(repo.updateDepartment).toHaveBeenCalledWith(30, expect.objectContaining({ isStore: true, isPharmacy: true }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ isStore: true, isPharmacy: true }) }), TX);
  });

  it("will not switch Store off, or deactivate, a department that holds stock", async () => {
    const { stockService } = await import("@/features/inventory/services/stockService");
    repo.getDepartment.mockResolvedValue(dept({ is_store: 1 }));
    stockService.departmentHoldsStock.mockResolvedValueOnce(true);
    await expect(departmentService.update(manager, 30, { ...validUpdate, isStore: false })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/still holds stock/) });
    stockService.departmentHoldsStock.mockResolvedValueOnce(true);
    await expect(departmentService.update(manager, 30, { ...validUpdate, isStore: true, isActive: false })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });

  it("will not switch Store or Pharmacy off while the department is in the store map", async () => {
    repo.getDepartment.mockResolvedValue(dept({ is_store: 1, is_pharmacy: 1 }));
    repo.isInStoreMap.mockResolvedValue(true);
    await expect(departmentService.update(manager, 30, { ...validUpdate, isStore: false })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/store map/) });
    await expect(departmentService.update(manager, 30, { ...validUpdate, isStore: true, isPharmacy: false })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/store map/) });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
    repo.isInStoreMap.mockResolvedValue(false);
  });

  it("will not deactivate a department that is in the store map, even with no stock (409)", async () => {
    repo.getDepartment.mockResolvedValue(dept({ is_store: 1 }));
    repo.isInStoreMap.mockResolvedValue(true);
    await expect(departmentService.update(manager, 30, { ...validUpdate, isStore: true, isActive: false })).rejects.toMatchObject({
      status: 409,
      message: "This department is in the store map. Remove it from the store map before deactivating it.",
    });
    expect(repo.isInStoreMap).toHaveBeenCalledWith(30);
    expect(repo.updateDepartment).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    repo.isInStoreMap.mockResolvedValue(false);
  });

  it("still deactivates a store that is not in the store map and holds no stock", async () => {
    repo.getDepartment.mockResolvedValue(dept({ is_store: 1 }));
    await departmentService.update(manager, 30, { ...validUpdate, isStore: true, isActive: false });
    expect(repo.updateDepartment).toHaveBeenCalledWith(30, expect.objectContaining({ isStore: true, isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Department HR deactivated" }), TX);
  });

  it("lets a store that is not in the map be switched off", async () => {
    repo.getDepartment.mockResolvedValue(dept({ is_store: 1 }));
    await departmentService.update(manager, 30, { ...validUpdate, isStore: false });
    expect(repo.updateDepartment).toHaveBeenCalled();
  });

  it("rejects a pharmacy that is not a store", async () => {
    await expect(departmentService.update(manager, 30, { ...validUpdate, isPharmacy: true, isStore: false })).rejects.toThrow();
    await expect(departmentService.create(manager, { ...validCreate, isPharmacy: true, isStore: false })).rejects.toThrow();
    expect(repo.updateDepartment).not.toHaveBeenCalled();
    expect(repo.insertDepartment).not.toHaveBeenCalled();
  });
});

describe("departmentService.update", () => {
  it("updates and audits old and new values in the same transaction", async () => {
    await departmentService.update(manager, 30, { ...validUpdate, name: "People & Culture", costCentre: "CC-10" });
    expect(repo.updateDepartment).toHaveBeenCalledWith(30, expect.objectContaining({ name: "People & Culture", costCentre: "CC-10", updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "departments",
        oldValues: expect.objectContaining({ name: "Human Resources", costCentre: null }),
        newValues: expect.objectContaining({ name: "People & Culture", costCentre: "CC-10" }),
      }),
      TX,
    );
  });

  it("is a 404 for a missing department", async () => {
    repo.getDepartment.mockResolvedValue(null);
    await expect(departmentService.update(manager, 99, validUpdate)).rejects.toMatchObject({ code: "DEPARTMENT_NOT_FOUND", status: 404 });
  });

  it("refuses a department under itself, or under one of its own sub-departments", async () => {
    await expect(departmentService.update(manager, 30, { ...validUpdate, parentDepartmentId: 30 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    // 31 sits under 30, so making 31 the parent of 30 would be a loop
    repo.getDepartment.mockImplementation(async (id) => dept({ id: Number(id), parent_department_id: Number(id) === 31 ? 30 : null }));
    repo.getParentId.mockImplementation(async (id) => (Number(id) === 31 ? 30 : null));
    await expect(departmentService.update(manager, 30, { ...validUpdate, parentDepartmentId: 31 })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: expect.stringMatching(/under itself/),
    });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });

  it("cannot deactivate a department that still has active sub-departments", async () => {
    repo.countActiveChildren.mockResolvedValue(2);
    await expect(departmentService.update(manager, 30, { ...validUpdate, isActive: false })).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/2 active sub-departments/),
    });
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });

  it("deactivates (never deletes) and the audit summary says so", async () => {
    await departmentService.update(manager, 30, { ...validUpdate, isActive: false });
    expect(repo.updateDepartment).toHaveBeenCalledWith(30, expect.objectContaining({ isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Department HR deactivated" }), TX);
  });

  it("cannot reactivate a department whose parent is inactive", async () => {
    repo.getDepartment.mockImplementation(async (id) =>
      Number(id) === 30 ? dept({ is_active: 0, parent_department_id: 5 }) : dept({ id: 5, is_active: 0 }),
    );
    await expect(departmentService.update(manager, 30, { ...validUpdate, parentDepartmentId: 5, isActive: true })).rejects.toBeTruthy();
    expect(repo.updateDepartment).not.toHaveBeenCalled();
  });

  it("changing the head needs the right to view users; leaving it alone does not", async () => {
    await expect(departmentService.update(noUsers, 30, { ...validUpdate, headUserId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(departmentService.update(noUsers, 30, validUpdate)).resolves.toBeUndefined();
  });
});

describe("departmentService.formOptions", () => {
  it("offers only the organizations the user may add to, and no user list without USER.VIEW", async () => {
    const orgScoped = makeActor({ permissions: [], scoped: { "DEPARTMENT.VIEW": { organizationIds: [3] }, "DEPARTMENT.ADD": { organizationIds: [3] } } });
    repo.listOrganizations.mockResolvedValue([{ id: 3, name: "A" }, { id: 4, name: "B" }]);
    const options = await departmentService.formOptions(orgScoped);
    expect(options.organizations).toEqual([{ id: 3, name: "A" }]);
    expect(repo.listHeadCandidates).not.toHaveBeenCalled();
    expect(options.headCandidates).toEqual([]);
  });
});
