import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextCode: vi.fn(async () => "FLR0009") } }));
vi.mock("@/features/floor/repositories/floorRepository", () => ({
  listFloors: vi.fn(),
  getFloor: vi.fn(),
  findByName: vi.fn(),
  insertFloor: vi.fn(),
  updateFloor: vi.fn(),
  getBuilding: vi.fn(),
  listBuildings: vi.fn(),
  countActiveChildren: vi.fn(),
}));

const repo = await import("@/features/floor/repositories/floorRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { floorService } = await import("@/features/floor/services/floorService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, building_id: 7, code: "FLR0001", name: "Main", level_number: 1, is_active: 1, parent_name: "Parent", ...patch });

const manager = makeActor({ permissions: ["FLOOR.ACCESS", "FLOOR.VIEW", "FLOOR.ADD", "FLOOR.EDIT"] });
const validCreate = { buildingId: 7, name: "New one", levelNumber: 2, };
const validUpdate = { name: "Main", levelNumber: 1, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getFloor.mockResolvedValue(row());
  repo.listFloors.mockResolvedValue([row()]);
  repo.findByName.mockResolvedValue(null);
  repo.insertFloor.mockResolvedValue(41);
  repo.getBuilding.mockResolvedValue({ id: 7, campus_id: 1, code: "X", name: "Parent", is_active: 1 });
  repo.listBuildings.mockResolvedValue([{ id: 7, name: "Parent" }]);
  repo.countActiveChildren.mockResolvedValue(0);
});

authorizationCases({
  name: "floorService.get (floor 40)",
  right: "FLOOR.VIEW",
  call: (actor) => floorService.get(actor, 40),
  untouched: () => expect(repo.getFloor).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "floorService.create",
  right: "FLOOR.ADD",
  call: (actor) => floorService.create(actor, validCreate),
  untouched: () => expect(repo.insertFloor).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "floorService.update (floor 40)",
  right: "FLOOR.EDIT",
  call: (actor) => floorService.update(actor, 40, validUpdate),
  untouched: () => expect(repo.updateFloor).not.toHaveBeenCalled(),
});

describe("floorService.list", () => {
  it("needs the View right and lists only the actor's campus", async () => {
    await expect(floorService.list(makeActor({ permissions: ["FLOOR.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listFloors).not.toHaveBeenCalled();
    await floorService.list(manager);
    expect(repo.listFloors).toHaveBeenCalledWith(1);
  });
});

describe("floorService.create", () => {
  it("issues the code in the transaction, inserts and audits, and returns id and code", async () => {
    const result = await floorService.create(manager, validCreate);
    expect(result).toEqual({ id: 41, code: "FLR0009" });
    expect(sequenceService.nextCode).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "FLOOR", prefix: "FLR" });
    expect(repo.insertFloor).toHaveBeenCalledWith(expect.objectContaining({ code: "FLR0009", name: "New one", createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "floors", summary: "Floor FLR0009 created" }),
      TX,
    );
  });

  it("ignores a code sent by the client", async () => {
    await floorService.create(manager, { ...validCreate, code: "HACK" });
    expect(repo.insertFloor).toHaveBeenCalledWith(expect.objectContaining({ code: "FLR0009" }), TX);
  });

  it("refuses a name that already exists in this building (409) and writes nothing", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(floorService.create(manager, validCreate)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertFloor).not.toHaveBeenCalled();
  });

  it("refuses a building of another campus, an unknown one or an inactive one", async () => {
    repo.getBuilding.mockResolvedValue({ id: 7, campus_id: 2, is_active: 1 });
    await expect(floorService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    repo.getBuilding.mockResolvedValue(null);
    await expect(floorService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    repo.getBuilding.mockResolvedValue({ id: 7, campus_id: 1, is_active: 0 });
    await expect(floorService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    expect(repo.insertFloor).not.toHaveBeenCalled();
  });

  it("offers only the buildings from formOptions", async () => {
    expect(await floorService.formOptions(manager)).toEqual({ buildings: [{ id: 7, name: "Parent" }] });
    expect(repo.listBuildings).toHaveBeenCalledWith(1);
  });
});

describe("floorService.update", () => {
  it("renames and audits in the same transaction", async () => {
    await floorService.update(manager, 40, { ...validUpdate, name: "Renamed" });
    expect(repo.updateFloor).toHaveBeenCalledWith(40, expect.objectContaining({ name: "Renamed", isActive: true, updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "floors", summary: "Floor FLR0001 updated" }),
      TX,
    );
  });

  it("says deactivated in the audit summary", async () => {
    await floorService.update(manager, 40, { ...validUpdate, isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Floor FLR0001 deactivated" }), TX);
  });

  it("refuses a name another one already has", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(floorService.update(manager, 40, { ...validUpdate, name: "Taken" })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateFloor).not.toHaveBeenCalled();
  });

  it("refuses to deactivate while it still has active rooms", async () => {
    repo.countActiveChildren.mockResolvedValue(3);
    await expect(floorService.update(manager, 40, { ...validUpdate, isActive: false })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateFloor).not.toHaveBeenCalled();
  });

  it("a floor of another campus is not found", async () => {
    repo.getFloor.mockResolvedValue(row({ campus_id: 2 }));
    await expect(floorService.get(manager, 40)).rejects.toMatchObject({ code: "FLOOR_NOT_FOUND" });
    await expect(floorService.update(manager, 40, validUpdate)).rejects.toMatchObject({ code: "FLOOR_NOT_FOUND" });
    expect(repo.updateFloor).not.toHaveBeenCalled();
  });

  it("rejects a blank name before touching the database", async () => {
    await expect(floorService.update(manager, 40, { ...validUpdate, name: " " })).rejects.toThrow();
    expect(repo.getFloor).not.toHaveBeenCalled();
  });
});
