import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextCode: vi.fn(async () => "DSG0004") } }));
vi.mock("@/features/seniority-level/services/seniorityLevelService", () => ({ seniorityLevelService: { listActive: vi.fn(), assertActiveForUse: vi.fn() } }));
vi.mock("@/features/designation/repositories/designationRepository", () => ({
  listDesignations: vi.fn(),
  getDesignation: vi.fn(),
  findByName: vi.fn(),
  insertDesignation: vi.fn(),
  updateDesignation: vi.fn(),
  getOrganization: vi.fn(),
  listOrganizations: vi.fn(),
}));

const repo = await import("@/features/designation/repositories/designationRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { seniorityLevelService } = await import("@/features/seniority-level/services/seniorityLevelService");
const { designationService } = await import("@/features/designation/services/designationService");

const ORG = 3;
const desig = (patch = {}) => ({ id: 40, organization_id: ORG, campus_id: 1, organization_name: "Dental College", code: "DSG0001", name: "Staff Nurse", is_active: 1, ...patch });

const manager = makeActor({ permissions: ["DESIGNATION.ACCESS", "DESIGNATION.VIEW", "DESIGNATION.ADD", "DESIGNATION.EDIT"] });
const validCreate = { organizationId: ORG, name: "Technician" };
const validUpdate = { name: "Staff Nurse", isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 1, code: "TDC", name: "Dental College", is_active: 1 });
  repo.getDesignation.mockResolvedValue(desig());
  repo.findByName.mockResolvedValue(null);
  repo.insertDesignation.mockResolvedValue(41);
  seniorityLevelService.listActive.mockResolvedValue([{ id: 4, name: "Assistant Manager", levelRank: 40 }, { id: 5, name: "Manager", levelRank: 50 }]);
  seniorityLevelService.assertActiveForUse.mockResolvedValue(undefined);
  repo.listDesignations.mockResolvedValue([desig()]);
  repo.listOrganizations.mockResolvedValue([{ id: ORG, campus_id: 1, code: "TDC", name: "Dental College" }]);
});

authorizationCases({
  name: "designationService.get (designation 40 in organization 3)",
  right: "DESIGNATION.VIEW",
  call: (actor) => designationService.get(actor, 40),
  untouched: () => expect(repo.getDesignation).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "designationService.create (into organization 3)",
  right: "DESIGNATION.ADD",
  call: (actor) => designationService.create(actor, validCreate),
  untouched: () => expect(repo.insertDesignation).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "designationService.update (designation 40 in organization 3)",
  right: "DESIGNATION.EDIT",
  call: (actor) => designationService.update(actor, 40, validUpdate),
  untouched: () => expect(repo.updateDesignation).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [ORG] }, notAllowed: { organizationIds: [9] } },
});

describe("designationService.list / formOptions", () => {
  it("needs the View right somewhere", async () => {
    await expect(designationService.list(makeActor({ permissions: ["DESIGNATION.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listDesignations).not.toHaveBeenCalled();
  });

  it("lists the actor's campus, limited in SQL by the scope", async () => {
    await designationService.list(manager);
    expect(repo.listDesignations).toHaveBeenCalledWith({ sql: "1 = 1", params: [] }, 1);
    const scoped = makeActor({ permissions: [], scoped: { "DESIGNATION.VIEW": { organizationIds: [3] } } });
    await designationService.list(scoped);
    const [where] = repo.listDesignations.mock.calls[1];
    expect(where.sql).toContain("g.organization_id IN (?)");
    expect(where.params).toEqual([3]);
  });

  it("offers only the organizations the Add right covers", async () => {
    repo.listOrganizations.mockResolvedValue([
      { id: 3, campus_id: 1, name: "Dental College" },
      { id: 4, campus_id: 1, name: "Medical College" },
    ]);
    const scoped = makeActor({ permissions: ["DESIGNATION.VIEW"], scoped: { "DESIGNATION.ADD": { organizationIds: [4] } } });
    await expect(designationService.formOptions(scoped)).resolves.toEqual({
      organizations: [{ id: 4, name: "Medical College" }],
      seniorityLevels: [{ id: 4, name: "Assistant Manager", levelRank: 40 }, { id: 5, name: "Manager", levelRank: 50 }],
    });
    expect(repo.listOrganizations).toHaveBeenCalledWith(1);
  });
});

describe("campus binding", () => {
  it("a designation of another campus is not found, for get and update", async () => {
    repo.getDesignation.mockResolvedValue(desig({ campus_id: 2 }));
    await expect(designationService.get(manager, 40)).rejects.toMatchObject({ code: "DESIGNATION_NOT_FOUND" });
    await expect(designationService.update(manager, 40, validUpdate)).rejects.toMatchObject({ code: "DESIGNATION_NOT_FOUND" });
    expect(repo.updateDesignation).not.toHaveBeenCalled();
  });
});

describe("designationService.create", () => {
  it("issues the code, inserts and audits in one transaction", async () => {
    await expect(designationService.create(manager, { ...validCreate, code: "HACK" })).resolves.toEqual({ id: 41, code: "DSG0004" });
    expect(sequenceService.nextCode).toHaveBeenCalledWith(TX, { campusId: manager.activeCampusId, documentType: "DESIGNATION", prefix: "DSG" });
    expect(repo.insertDesignation).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, code: "DSG0004", name: "Technician", createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "designations", entityId: 41, summary: "Designation DSG0004 created" }),
      TX,
    );
  });

  it("validates the name", async () => {
    await expect(designationService.create(manager, { ...validCreate, name: " " })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.insertDesignation).not.toHaveBeenCalled();
  });

  it("refuses an inactive organization or one of another campus", async () => {
    repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 1, is_active: 0 });
    await expect(designationService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getOrganization.mockResolvedValue({ id: ORG, campus_id: 2, is_active: 1 });
    await expect(designationService.create(manager, validCreate)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertDesignation).not.toHaveBeenCalled();
  });

  it("refuses a name already used in the organization with a 409", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(designationService.create(manager, validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(repo.insertDesignation).not.toHaveBeenCalled();
  });

  it("turns a duplicate-key error into a 409", async () => {
    repo.insertDesignation.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(designationService.create(manager, validCreate)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });
});

describe("designationService — seniority level", () => {
  const refuse = () => seniorityLevelService.assertActiveForUse.mockRejectedValue(Object.assign(new Error("Choose an active seniority level."), { code: "VALIDATION_ERROR", status: 422 }));

  it("creates with a level: checks it on the transaction's connection, stores it and audits it", async () => {
    await designationService.create(manager, { ...validCreate, seniorityLevelId: 4 });
    expect(seniorityLevelService.assertActiveForUse).toHaveBeenCalledWith(manager, 4, TX);
    expect(repo.insertDesignation).toHaveBeenCalledWith(expect.objectContaining({ seniorityLevelId: 4 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", newValues: expect.objectContaining({ seniorityLevelId: 4 }) }), TX);
  });

  it("creates with no level when it is null, blank or absent, and never asks about a level (Review Focus 2)", async () => {
    for (const seniorityLevelId of [null, "", undefined]) {
      repo.insertDesignation.mockClear();
      await designationService.create(manager, { ...validCreate, seniorityLevelId });
      expect(repo.insertDesignation).toHaveBeenCalledWith(expect.objectContaining({ seniorityLevelId: null }), TX);
    }
    expect(seniorityLevelService.assertActiveForUse).not.toHaveBeenCalled();
  });

  it("refuses an inactive, unknown or other-campus level on create and on update, and writes nothing (Review Focus 4)", async () => {
    refuse();
    await expect(designationService.create(manager, { ...validCreate, seniorityLevelId: 99 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertDesignation).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    await expect(designationService.update(manager, 40, { ...validUpdate, seniorityLevelId: 99 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.updateDesignation).not.toHaveBeenCalled();
  });

  it("updates the level, checks the new one on the transaction's connection and audits the old and new level", async () => {
    repo.getDesignation.mockResolvedValue(desig({ seniority_level_id: 4 }));
    await designationService.update(manager, 40, { ...validUpdate, seniorityLevelId: 5 });
    expect(seniorityLevelService.assertActiveForUse).toHaveBeenCalledWith(manager, 5, TX);
    expect(repo.updateDesignation).toHaveBeenCalledWith(40, expect.objectContaining({ seniorityLevelId: 5 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ oldValues: expect.objectContaining({ seniorityLevelId: 4 }), newValues: expect.objectContaining({ seniorityLevelId: 5 }) }),
      TX,
    );
  });

  it("can remove the level (null) without asking about any level", async () => {
    repo.getDesignation.mockResolvedValue(desig({ seniority_level_id: 4 }));
    await designationService.update(manager, 40, { ...validUpdate, seniorityLevelId: null });
    expect(repo.updateDesignation).toHaveBeenCalledWith(40, expect.objectContaining({ seniorityLevelId: null }), TX);
    expect(seniorityLevelService.assertActiveForUse).not.toHaveBeenCalled();
  });

  it("an ACTIVE designation is always checked against its level, even when the level is unchanged (an active designation never keeps an inactive level)", async () => {
    repo.getDesignation.mockResolvedValue(desig({ seniority_level_id: 4 }));
    await designationService.update(manager, 40, { ...validUpdate, seniorityLevelId: 4 });
    expect(seniorityLevelService.assertActiveForUse).toHaveBeenCalledWith(manager, 4, TX);
    refuse();
    await expect(designationService.update(manager, 40, { ...validUpdate, seniorityLevelId: 4 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("an INACTIVE designation may keep a level that was deactivated since, but cannot be reactivated with it", async () => {
    repo.getDesignation.mockResolvedValue(desig({ is_active: 0, seniority_level_id: 4 }));
    await designationService.update(manager, 40, { name: "Staff Nurse", isActive: false, seniorityLevelId: 4 }); // renamed/kept inactive: no check
    expect(seniorityLevelService.assertActiveForUse).not.toHaveBeenCalled();
    expect(repo.updateDesignation).toHaveBeenCalled();
    refuse();
    await expect(designationService.update(manager, 40, { name: "Staff Nurse", isActive: true, seniorityLevelId: 4 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("designationService.update", () => {
  it("updates and audits old and new values in the same transaction", async () => {
    await designationService.update(manager, 40, { name: "Senior Nurse", isActive: true });
    expect(repo.updateDesignation).toHaveBeenCalledWith(40, expect.objectContaining({ name: "Senior Nurse", updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "designations",
        summary: "Designation DSG0001 updated",
        oldValues: { name: "Staff Nurse", isActive: true, seniorityLevelId: null },
        newValues: { name: "Senior Nurse", isActive: true, seniorityLevelId: null },
      }),
      TX,
    );
  });

  it("audits a deactivation by name", async () => {
    await designationService.update(manager, 40, { name: "Staff Nurse", isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Designation DSG0001 deactivated" }), TX);
  });

  it("refuses renaming to a name another designation of the organization has, but not keeping its own", async () => {
    repo.findByName.mockResolvedValue({ id: 99 });
    await expect(designationService.update(manager, 40, { name: "Technician", isActive: true })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.updateDesignation).not.toHaveBeenCalled();
    await designationService.update(manager, 40, validUpdate); // name unchanged: no lookup, no conflict
    expect(repo.updateDesignation).toHaveBeenCalled();
  });

  it("404s a missing designation", async () => {
    repo.getDesignation.mockResolvedValue(null);
    await expect(designationService.update(manager, 99, validUpdate)).rejects.toMatchObject({ code: "DESIGNATION_NOT_FOUND", status: 404 });
  });
});
