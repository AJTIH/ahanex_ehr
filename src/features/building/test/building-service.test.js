import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextCode: vi.fn(async () => "BLD0009") } }));
vi.mock("@/features/building/repositories/buildingRepository", () => ({
  listBuildings: vi.fn(),
  getBuilding: vi.fn(),
  findByName: vi.fn(),
  insertBuilding: vi.fn(),
  updateBuilding: vi.fn(),
  countActiveChildren: vi.fn(),
  getOrganization: vi.fn(),
  listOrganizations: vi.fn(),
}));

const repo = await import("@/features/building/repositories/buildingRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { buildingService } = await import("@/features/building/services/buildingService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, organization_id: null, code: "BLD0001", name: "Main", level_number: 1, is_active: 1, parent_name: "Parent", ...patch });

const manager = makeActor({ permissions: ["BUILDING.ACCESS", "BUILDING.VIEW", "BUILDING.ADD", "BUILDING.EDIT"] });
const validCreate = { name: "New one", organizationId: null };
const validUpdate = { name: "Main", organizationId: null, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getBuilding.mockResolvedValue(row());
  repo.listBuildings.mockResolvedValue([row()]);
  repo.findByName.mockResolvedValue(null);
  repo.insertBuilding.mockResolvedValue(41);
  repo.countActiveChildren.mockResolvedValue(0);
  repo.getOrganization.mockResolvedValue({ id: 3, campus_id: 1, code: "TDC", name: "Dental College", is_active: 1 });
  repo.listOrganizations.mockResolvedValue([{ id: 3, name: "Dental College" }]);
});

authorizationCases({
  name: "buildingService.get (building 40)",
  right: "BUILDING.VIEW",
  call: (actor) => buildingService.get(actor, 40),
  untouched: () => expect(repo.getBuilding).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "buildingService.create",
  right: "BUILDING.ADD",
  call: (actor) => buildingService.create(actor, validCreate),
  untouched: () => expect(repo.insertBuilding).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "buildingService.update (building 40)",
  right: "BUILDING.EDIT",
  call: (actor) => buildingService.update(actor, 40, validUpdate),
  untouched: () => expect(repo.updateBuilding).not.toHaveBeenCalled(),
});

describe("buildingService.list", () => {
  it("needs the View right and lists only the actor's campus", async () => {
    await expect(buildingService.list(makeActor({ permissions: ["BUILDING.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listBuildings).not.toHaveBeenCalled();
    await buildingService.list(manager);
    expect(repo.listBuildings).toHaveBeenCalledWith(1);
  });
});

describe("buildingService.create", () => {
  it("issues the code in the transaction, inserts and audits, and returns id and code", async () => {
    const result = await buildingService.create(manager, validCreate);
    expect(result).toEqual({ id: 41, code: "BLD0009" });
    expect(sequenceService.nextCode).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "BUILDING", prefix: "BLD" });
    expect(repo.insertBuilding).toHaveBeenCalledWith(expect.objectContaining({ code: "BLD0009", name: "New one", createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "buildings", summary: "Building BLD0009 created" }),
      TX,
    );
  });

  it("ignores a code sent by the client", async () => {
    await buildingService.create(manager, { ...validCreate, code: "HACK" });
    expect(repo.insertBuilding).toHaveBeenCalledWith(expect.objectContaining({ code: "BLD0009" }), TX);
  });

  it("refuses a name that already exists in this campus (409) and writes nothing", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(buildingService.create(manager, validCreate)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertBuilding).not.toHaveBeenCalled();
  });
});

describe("buildingService.update", () => {
  it("renames and audits in the same transaction", async () => {
    await buildingService.update(manager, 40, { ...validUpdate, name: "Renamed" });
    expect(repo.updateBuilding).toHaveBeenCalledWith(40, expect.objectContaining({ name: "Renamed", isActive: true, updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "buildings", summary: "Building BLD0001 updated" }),
      TX,
    );
  });

  it("says deactivated in the audit summary", async () => {
    await buildingService.update(manager, 40, { ...validUpdate, isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Building BLD0001 deactivated" }), TX);
  });

  it("refuses a name another one already has", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(buildingService.update(manager, 40, { ...validUpdate, name: "Taken" })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateBuilding).not.toHaveBeenCalled();
  });

  it("refuses to deactivate while it still has active floors", async () => {
    repo.countActiveChildren.mockResolvedValue(3);
    await expect(buildingService.update(manager, 40, { ...validUpdate, isActive: false })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateBuilding).not.toHaveBeenCalled();
  });

  it("gives a building to an organization and audits the owner", async () => {
    await buildingService.update(manager, 40, { ...validUpdate, organizationId: 3 });
    expect(repo.updateBuilding).toHaveBeenCalledWith(40, expect.objectContaining({ organizationId: 3 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ oldValues: expect.objectContaining({ organizationId: null }), newValues: expect.objectContaining({ organizationId: 3 }) }),
      TX,
    );
  });

  it("a building of another campus is not found", async () => {
    repo.getBuilding.mockResolvedValue(row({ campus_id: 2 }));
    await expect(buildingService.get(manager, 40)).rejects.toMatchObject({ code: "BUILDING_NOT_FOUND" });
    await expect(buildingService.update(manager, 40, validUpdate)).rejects.toMatchObject({ code: "BUILDING_NOT_FOUND" });
    expect(repo.updateBuilding).not.toHaveBeenCalled();
  });

  it("rejects a blank name before touching the database", async () => {
    await expect(buildingService.update(manager, 40, { ...validUpdate, name: " " })).rejects.toThrow();
    expect(repo.getBuilding).not.toHaveBeenCalled();
  });
});

describe("buildingService owning organization", () => {
  it("creates a building for an organization, or for none", async () => {
    await buildingService.create(manager, { name: "Owned", organizationId: 3 });
    expect(repo.insertBuilding).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 3 }), TX);
    await buildingService.create(manager, { name: "Unowned" });
    expect(repo.insertBuilding).toHaveBeenLastCalledWith(expect.objectContaining({ organizationId: null }), TX);
  });

  it("refuses an organization of another campus, an unknown one or an inactive one", async () => {
    repo.getOrganization.mockResolvedValue({ id: 3, campus_id: 2, is_active: 1 });
    await expect(buildingService.create(manager, { name: "X", organizationId: 3 })).rejects.toMatchObject({ status: 400 });
    repo.getOrganization.mockResolvedValue(null);
    await expect(buildingService.create(manager, { name: "X", organizationId: 3 })).rejects.toMatchObject({ status: 400 });
    repo.getOrganization.mockResolvedValue({ id: 3, campus_id: 1, is_active: 0 });
    await expect(buildingService.update(manager, 40, { ...validUpdate, organizationId: 3 })).rejects.toMatchObject({ status: 400 });
    expect(repo.insertBuilding).not.toHaveBeenCalled();
    expect(repo.updateBuilding).not.toHaveBeenCalled();
  });

  it("does not re-check an unchanged organization, so an inactive owner never blocks a rename", async () => {
    repo.getBuilding.mockResolvedValue(row({ organization_id: 3 }));
    repo.getOrganization.mockResolvedValue({ id: 3, campus_id: 1, is_active: 0 });
    await buildingService.update(manager, 40, { ...validUpdate, organizationId: 3, name: "Renamed" });
    expect(repo.updateBuilding).toHaveBeenCalled();
  });

  it("offers the active organizations from formOptions", async () => {
    expect(await buildingService.formOptions(manager)).toEqual({ organizations: [{ id: 3, name: "Dental College" }] });
    expect(repo.listOrganizations).toHaveBeenCalledWith(1);
  });
});
