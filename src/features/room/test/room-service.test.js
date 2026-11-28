import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/services/sequenceService", () => ({ sequenceService: { nextCode: vi.fn(async () => "RM0009") } }));
vi.mock("@/features/room/repositories/roomRepository", () => ({
  listRooms: vi.fn(),
  getRoom: vi.fn(),
  findByName: vi.fn(),
  insertRoom: vi.fn(),
  updateRoom: vi.fn(),
  getFloor: vi.fn(),
  listFloors: vi.fn(),
}));

const repo = await import("@/features/room/repositories/roomRepository");
const { auditService } = await import("@/services/auditService");
const { sequenceService } = await import("@/services/sequenceService");
const { roomService } = await import("@/features/room/services/roomService");

const row = (patch = {}) => ({ id: 40, campus_id: 1, floor_id: 7, code: "RM0001", name: "Main", level_number: 1, is_active: 1, parent_name: "Parent", ...patch });

const manager = makeActor({ permissions: ["ROOM.ACCESS", "ROOM.VIEW", "ROOM.ADD", "ROOM.EDIT"] });
const validCreate = { floorId: 7, name: "New one",  };
const validUpdate = { name: "Main",  isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getRoom.mockResolvedValue(row());
  repo.listRooms.mockResolvedValue([row()]);
  repo.findByName.mockResolvedValue(null);
  repo.insertRoom.mockResolvedValue(41);
  repo.getFloor.mockResolvedValue({ id: 7, campus_id: 1, code: "X", name: "Parent", is_active: 1 });
  repo.listFloors.mockResolvedValue([{ id: 7, name: "Parent" }]);
});

authorizationCases({
  name: "roomService.get (room 40)",
  right: "ROOM.VIEW",
  call: (actor) => roomService.get(actor, 40),
  untouched: () => expect(repo.getRoom).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "roomService.create",
  right: "ROOM.ADD",
  call: (actor) => roomService.create(actor, validCreate),
  untouched: () => expect(repo.insertRoom).not.toHaveBeenCalled(),
});

authorizationCases({
  name: "roomService.update (room 40)",
  right: "ROOM.EDIT",
  call: (actor) => roomService.update(actor, 40, validUpdate),
  untouched: () => expect(repo.updateRoom).not.toHaveBeenCalled(),
});

describe("roomService.list", () => {
  it("needs the View right and lists only the actor's campus", async () => {
    await expect(roomService.list(makeActor({ permissions: ["ROOM.ACCESS"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listRooms).not.toHaveBeenCalled();
    await roomService.list(manager);
    expect(repo.listRooms).toHaveBeenCalledWith(1);
  });
});

describe("roomService.create", () => {
  it("issues the code in the transaction, inserts and audits, and returns id and code", async () => {
    const result = await roomService.create(manager, validCreate);
    expect(result).toEqual({ id: 41, code: "RM0009" });
    expect(sequenceService.nextCode).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "ROOM", prefix: "RM" });
    expect(repo.insertRoom).toHaveBeenCalledWith(expect.objectContaining({ code: "RM0009", name: "New one", createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CREATE", entityType: "rooms", summary: "Room RM0009 created" }),
      TX,
    );
  });

  it("ignores a code sent by the client", async () => {
    await roomService.create(manager, { ...validCreate, code: "HACK" });
    expect(repo.insertRoom).toHaveBeenCalledWith(expect.objectContaining({ code: "RM0009" }), TX);
  });

  it("refuses a name that already exists on this floor (409) and writes nothing", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(roomService.create(manager, validCreate)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertRoom).not.toHaveBeenCalled();
  });

  it("refuses a floor of another campus, an unknown one or an inactive one", async () => {
    repo.getFloor.mockResolvedValue({ id: 7, campus_id: 2, is_active: 1 });
    await expect(roomService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    repo.getFloor.mockResolvedValue(null);
    await expect(roomService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    repo.getFloor.mockResolvedValue({ id: 7, campus_id: 1, is_active: 0 });
    await expect(roomService.create(manager, validCreate)).rejects.toMatchObject({ status: 400 });
    expect(repo.insertRoom).not.toHaveBeenCalled();
  });

  it("offers only the floors from formOptions", async () => {
    expect(await roomService.formOptions(manager)).toEqual({ floors: [{ id: 7, name: "Parent" }] });
    expect(repo.listFloors).toHaveBeenCalledWith(1);
  });
});

describe("roomService.update", () => {
  it("renames and audits in the same transaction", async () => {
    await roomService.update(manager, 40, { ...validUpdate, name: "Renamed" });
    expect(repo.updateRoom).toHaveBeenCalledWith(40, expect.objectContaining({ name: "Renamed", isActive: true, updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "UPDATE", entityType: "rooms", summary: "Room RM0001 updated" }),
      TX,
    );
  });

  it("says deactivated in the audit summary", async () => {
    await roomService.update(manager, 40, { ...validUpdate, isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ summary: "Room RM0001 deactivated" }), TX);
  });

  it("refuses a name another one already has", async () => {
    repo.findByName.mockResolvedValue({ id: 5 });
    await expect(roomService.update(manager, 40, { ...validUpdate, name: "Taken" })).rejects.toMatchObject({ status: 409 });
    expect(repo.updateRoom).not.toHaveBeenCalled();
  });

  it("a room of another campus is not found", async () => {
    repo.getRoom.mockResolvedValue(row({ campus_id: 2 }));
    await expect(roomService.get(manager, 40)).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    await expect(roomService.update(manager, 40, validUpdate)).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    expect(repo.updateRoom).not.toHaveBeenCalled();
  });

  it("rejects a blank name before touching the database", async () => {
    await expect(roomService.update(manager, 40, { ...validUpdate, name: " " })).rejects.toThrow();
    expect(repo.getRoom).not.toHaveBeenCalled();
  });
});
