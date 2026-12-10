import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-station/repositories/ipStationRepository", () => ({
  listStations: vi.fn(),
  getStation: vi.fn(),
  lockStation: vi.fn(),
  insertStation: vi.fn(),
  updateStation: vi.fn(),
  listStationRoomIds: vi.fn(),
  replaceRooms: vi.fn(),
  roomsTakenElsewhere: vi.fn(),
  activeRoomIdsOfCampus: vi.fn(),
  listDepartments: vi.fn(),
  getDepartmentOfCampus: vi.fn(),
  listFreeRooms: vi.fn(),
}));

const repo = await import("@/features/ip-station/repositories/ipStationRepository");
const { auditService } = await import("@/services/auditService");
const { ipStationService } = await import("@/features/ip-station/services/ipStationService");

const ALL = ["IP.STATION.ACCESS", "IP.STATION.VIEW", "IP.STATION.ADD", "IP.STATION.EDIT"];
const manager = makeActor({ id: 60, permissions: ALL });

const station = (extra = {}) => ({ id: 5, campusId: 1, code: "NS1", name: "Ward A", departmentId: 4, departmentName: "Nursing", isStockable: true, isActive: true, ...extra });
const input = (extra = {}) => ({ code: "ns1", name: "Ward A", departmentId: 4, roomIds: [3, 7], ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getDepartmentOfCampus.mockResolvedValue(4);
  repo.activeRoomIdsOfCampus.mockImplementation(async (campusId, ids) => ids);
  repo.roomsTakenElsewhere.mockResolvedValue([]);
  repo.insertStation.mockResolvedValue(5);
  repo.lockStation.mockResolvedValue(station());
  repo.listStationRoomIds.mockResolvedValue([3]);
  repo.listStations.mockResolvedValue([station({ rooms: [] })]);
  repo.listDepartments.mockResolvedValue([]);
  repo.listFreeRooms.mockResolvedValue([]);
});

authorizationCases({ name: "ipStationService.list", right: "IP.STATION.VIEW", call: (a) => ipStationService.list(a), untouched: () => expect(repo.listStations).not.toHaveBeenCalled() });
authorizationCases({ name: "ipStationService.create", right: "IP.STATION.ADD", call: (a) => ipStationService.create(a, input()), untouched: () => expect(repo.insertStation).not.toHaveBeenCalled() });
authorizationCases({ name: "ipStationService.update", right: "IP.STATION.EDIT", call: (a) => ipStationService.update(a, 5, { name: "Ward A", departmentId: 4, roomIds: [3] }), untouched: () => expect(repo.updateStation).not.toHaveBeenCalled() });

describe("create", () => {
  it("saves the station and its rooms in one transaction and audits", async () => {
    expect(await ipStationService.create(manager, input())).toEqual({ id: 5 });
    expect(repo.insertStation).toHaveBeenCalledWith(expect.objectContaining({ code: "NS1", name: "Ward A", departmentId: 4, campusId: 1, createdBy: manager.id }), TX);
    expect(repo.replaceRooms).toHaveBeenCalledWith(5, [3, 7], manager.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_STATION_CREATED", entityType: "ip_nursing_stations", entityId: 5 }), TX);
  });

  it("refuses a room that is already in another station, naming both", async () => {
    repo.roomsTakenElsewhere.mockResolvedValue([{ roomId: 3, roomName: "Room 3", stationName: "Ward B" }]);
    await expect(ipStationService.create(manager, input())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Room 3 is already in Ward B/) });
    expect(repo.insertStation).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a department or a room of another campus", async () => {
    repo.getDepartmentOfCampus.mockResolvedValue(null);
    await expect(ipStationService.create(manager, input())).rejects.toMatchObject({ status: 400 });
    repo.getDepartmentOfCampus.mockResolvedValue(4);
    repo.activeRoomIdsOfCampus.mockResolvedValue([3]);
    await expect(ipStationService.create(manager, input())).rejects.toMatchObject({ status: 400 });
  });

  it("turns a repeated code or name into a conflict", async () => {
    repo.insertStation.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipStationService.create(manager, input())).rejects.toMatchObject({ status: 409 });
  });
});

describe("update", () => {
  it("replaces the rooms, ignoring its own rooms as taken, and audits old and new", async () => {
    await ipStationService.update(manager, 5, { name: "Ward A2", departmentId: 4, roomIds: [3, 8], isActive: true });
    expect(repo.roomsTakenElsewhere).toHaveBeenCalledWith([3, 8], 5, TX);
    expect(repo.updateStation).toHaveBeenCalledWith(5, expect.objectContaining({ name: "Ward A2", updatedBy: manager.id }), TX);
    expect(repo.replaceRooms).toHaveBeenCalledWith(5, [3, 8], manager.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "IP_STATION_UPDATED", oldValues: expect.objectContaining({ roomIds: [3] }), newValues: expect.objectContaining({ roomIds: [3, 8] }) }),
      TX,
    );
  });

  it("can switch a station off while it still has rooms", async () => {
    await ipStationService.update(manager, 5, { name: "Ward A", departmentId: 4, roomIds: [3], isActive: false });
    expect(repo.updateStation).toHaveBeenCalledWith(5, expect.objectContaining({ isActive: false }), TX);
  });

  it("does not find a station of another campus or an unknown one", async () => {
    repo.lockStation.mockResolvedValue(station({ campusId: 2 }));
    await expect(ipStationService.update(manager, 5, { name: "X", departmentId: 4, roomIds: [] })).rejects.toMatchObject({ status: 404 });
    repo.lockStation.mockResolvedValue(null);
    await expect(ipStationService.update(manager, 99, { name: "X", departmentId: 4, roomIds: [] })).rejects.toMatchObject({ status: 404 });
  });
});

describe("list", () => {
  it("gives the choices only to a user who can add or edit", async () => {
    const viewer = makeActor({ id: 61, permissions: ["IP.STATION.ACCESS", "IP.STATION.VIEW"] });
    const result = await ipStationService.list(viewer);
    expect(result).toMatchObject({ canAdd: false, canEdit: false });
    expect(repo.listDepartments).not.toHaveBeenCalled();
    await ipStationService.list(manager);
    expect(repo.listDepartments).toHaveBeenCalledWith(1);
  });
});
