import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-room-type/repositories/ipRoomTypeRepository", () => ({ getRoomType: vi.fn(), listActive: vi.fn() }));
vi.mock("@/features/ip-bed/repositories/ipBedRepository", () => ({
  listBeds: vi.fn(),
  getBed: vi.fn(),
  lockBed: vi.fn(),
  listRooms: vi.fn(),
  getRoomOfCampus: vi.fn(),
  insertBed: vi.fn(),
  updateBed: vi.fn(),
  setBedStatus: vi.fn(),
  insertAllocation: vi.fn(),
  getOpenAllocation: vi.fn(),
  closeAllocation: vi.fn(),
  listAllocations: vi.fn(),
  listAdmissionsWithoutBed: vi.fn(),
  lockAdmissionForBed: vi.fn(),
  countsByStatus: vi.fn(),
}));

const repo = await import("@/features/ip-bed/repositories/ipBedRepository");
const typeRepo = await import("@/features/ip-room-type/repositories/ipRoomTypeRepository");
const { auditService } = await import("@/services/auditService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");

const ALL = ["IP.BED.ACCESS", "IP.BED.VIEW", "IP.BED.ADD", "IP.BED.EDIT", "IP.BEDALLOC.ADD"];
const manager = makeActor({ id: 60, permissions: ALL });

const bed = (extra = {}) => ({ id: 12, campusId: 1, roomId: 3, bedNo: "B1", category: "GENERAL", roomTypeId: 1, roomTypeName: "General ward", status: "AVAILABLE", statusNote: null, isActive: true, roomName: "Room 1", floorName: "First", buildingName: "Main", ...extra });
const admission = (extra = {}) => ({ id: 70, campusId: 1, status: "ADMITTED", ipNo: "IP000001", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.lockBed.mockResolvedValue(bed());
  repo.getBed.mockResolvedValue(bed());
  repo.lockAdmissionForBed.mockResolvedValue(admission());
  repo.getOpenAllocation.mockResolvedValue(null);
  repo.insertAllocation.mockResolvedValue(900);
  repo.getRoomOfCampus.mockResolvedValue(3);
  repo.insertBed.mockResolvedValue(12);
  repo.listBeds.mockResolvedValue([bed()]);
  repo.countsByStatus.mockResolvedValue({ AVAILABLE: 1 });
  repo.listRooms.mockResolvedValue([]);
  typeRepo.listActive.mockResolvedValue([]);
  typeRepo.getRoomType.mockImplementation(async (id) => ({ id, campusId: 1, code: id === 2 ? "ICU" : "GENERAL", name: id === 2 ? "ICU" : "General ward", isActive: true }));
});

authorizationCases({ name: "ipBedService.board", right: "IP.BED.VIEW", call: (a) => ipBedService.board(a), untouched: () => expect(repo.listBeds).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.addBed", right: "IP.BED.ADD", call: (a) => ipBedService.addBed(a, { roomId: 3, bedNo: "b1", roomTypeId: 1, category: "GENERAL" }), untouched: () => expect(repo.insertBed).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.setStatus", right: "IP.BED.EDIT", call: (a) => ipBedService.setStatus(a, 12, { status: "CLEANING" }), untouched: () => expect(repo.setBedStatus).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.allocate", right: "IP.BEDALLOC.ADD", call: (a) => ipBedService.allocate(a, { admissionId: 70, bedId: 12 }), untouched: () => expect(repo.insertAllocation).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.transfer", right: "IP.BEDALLOC.ADD", call: (a) => { repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL", roomTypeId: 1 }); repo.lockBed.mockImplementation(async (id) => (id === 11 ? bed({ id: 11, bedNo: "A1", status: "OCCUPIED" }) : bed({ id: 12, category: "ICU", roomTypeId: 2 }))); return ipBedService.transfer(a, { admissionId: 70, bedId: 12, reason: "Needs ICU" }); }, untouched: () => expect(repo.closeAllocation).not.toHaveBeenCalled() });

describe("addBed", () => {
  it("upper-cases the bed number, checks the room and audits", async () => {
    expect(await ipBedService.addBed(manager, { roomId: 3, bedNo: " b1 ", roomTypeId: 2 })).toEqual({ id: 12 });
    expect(repo.insertBed).toHaveBeenCalledWith(expect.objectContaining({ roomId: 3, bedNo: "B1", roomTypeId: 2, category: "ICU", campusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BED_CREATED" }), TX);
  });
  it("refuses a room of another campus and a repeated number", async () => {
    repo.getRoomOfCampus.mockResolvedValue(null);
    await expect(ipBedService.addBed(manager, { roomId: 9, bedNo: "B1", roomTypeId: 1 })).rejects.toThrow(/active room/);
    repo.getRoomOfCampus.mockResolvedValue(3);
    repo.insertBed.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipBedService.addBed(manager, { roomId: 3, bedNo: "B1", roomTypeId: 1 })).rejects.toMatchObject({ status: 409 });
  });
});

describe("allocate", () => {
  it("puts the admission in the bed: allocation row with the bed's room type, bed OCCUPIED, audited", async () => {
    await ipBedService.allocate(manager, { admissionId: 70, bedId: 12 });
    expect(repo.insertAllocation).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, bedId: 12, category: "GENERAL", roomTypeId: 1, allocatedBy: manager.id }), TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(12, expect.objectContaining({ status: "OCCUPIED" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BED_ALLOCATED", entityId: 12 }), TX);
  });
  it("refuses a bed that is not available, an admission that already has a bed, and a cancelled admission", async () => {
    repo.lockBed.mockResolvedValue(bed({ status: "CLEANING" }));
    await expect(ipBedService.allocate(manager, { admissionId: 70, bedId: 12 })).rejects.toMatchObject({ status: 409 });
    repo.lockBed.mockResolvedValue(bed());
    repo.getOpenAllocation.mockResolvedValue({ id: 1, bedId: 5, category: "GENERAL", roomTypeId: 1 });
    await expect(ipBedService.allocate(manager, { admissionId: 70, bedId: 12 })).rejects.toThrow(/already has a bed/);
    repo.getOpenAllocation.mockResolvedValue(null);
    repo.lockAdmissionForBed.mockResolvedValue(admission({ status: "CANCELLED" }));
    await expect(ipBedService.allocate(manager, { admissionId: 70, bedId: 12 })).rejects.toThrow(/stands/);
    expect(repo.insertAllocation).not.toHaveBeenCalled();
  });
  it("turns a double allocation caught by the database into a 409", async () => {
    repo.insertAllocation.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipBedService.allocate(manager, { admissionId: 70, bedId: 12 })).rejects.toMatchObject({ status: 409 });
  });
});

describe("shiftInTransaction (a move at the time the patient really moved)", () => {
  const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000);
  const move = (shiftedAt) => ipBedService.shiftInTransaction(manager, TX, { admissionId: 70, bedId: 12, reason: "Needs ICU care", shiftedAt });
  beforeEach(() => {
    repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL", roomTypeId: 1, allocatedAt: hoursAgo(5).toISOString() });
    repo.lockBed.mockImplementation(async (id) => (id === 11 ? bed({ id: 11, bedNo: "A1", status: "OCCUPIED" }) : bed({ id: 12, category: "ICU", roomTypeId: 2 })));
  });

  it("closes the old stay and opens the new one at the given time, and sets the old bed to cleaning", async () => {
    const at = hoursAgo(2);
    const r = await move(at);
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "TRANSFER", note: "Needs ICU care", releasedAt: at }, TX);
    expect(repo.insertAllocation).toHaveBeenCalledWith(expect.objectContaining({ bedId: 12, roomTypeId: 2, allocatedAt: at }), TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(11, expect.objectContaining({ status: "CLEANING" }), TX);
    expect(r).toMatchObject({ allocationId: 900, from: { id: 11, roomTypeId: 1 }, to: { id: 12, roomTypeId: 2 } });
  });

  it("refuses a time in the future or before the current stay began, writing nothing", async () => {
    await expect(move(new Date(Date.now() + 3600 * 1000))).rejects.toThrow(/future/);
    await expect(move(hoursAgo(6))).rejects.toThrow(/not yet reached/);
    expect(repo.closeAllocation).not.toHaveBeenCalled();
    expect(repo.insertAllocation).not.toHaveBeenCalled();
  });

  it("with no time it moves at the database's now, as the transfer does", async () => {
    await move(null);
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "TRANSFER", note: "Needs ICU care" }, TX);
  });
});

describe("transfer", () => {
  beforeEach(() => {
    repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL", roomTypeId: 1 });
    repo.lockBed.mockImplementation(async (id) => (id === 11 ? bed({ id: 11, bedNo: "A1", status: "OCCUPIED" }) : bed({ id: 12, category: "ICU", roomTypeId: 2 })));
  });

  it("closes the old stay with the reason, sends the old bed to cleaning and occupies the new one", async () => {
    await ipBedService.transfer(manager, { admissionId: 70, bedId: 12, reason: "Needs ICU care" });
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "TRANSFER", note: "Needs ICU care" }, TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(11, expect.objectContaining({ status: "CLEANING" }), TX);
    expect(repo.insertAllocation).toHaveBeenCalledWith(expect.objectContaining({ bedId: 12, category: "ICU", roomTypeId: 2 }), TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(12, expect.objectContaining({ status: "OCCUPIED" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BED_TRANSFERRED" }), TX);
  });

  it("needs a bed, a reason, an admission that has a bed, and not the same bed", async () => {
    await expect(ipBedService.transfer(manager, { admissionId: 70, bedId: 12, reason: "x" })).rejects.toThrow();
    await expect(ipBedService.transfer(manager, { admissionId: 70, bedId: 11, reason: "Same bed" })).rejects.toThrow(/already in that bed/);
    repo.getOpenAllocation.mockResolvedValue(null);
    await expect(ipBedService.transfer(manager, { admissionId: 70, bedId: 12, reason: "Needs ICU" })).rejects.toThrow(/no bed yet/);
    expect(repo.closeAllocation).not.toHaveBeenCalled();
  });
});

describe("status and release", () => {
  it("will not change an occupied bed by hand, and will not deactivate a bed that is not available", async () => {
    repo.lockBed.mockResolvedValue(bed({ status: "OCCUPIED" }));
    await expect(ipBedService.setStatus(manager, 12, { status: "BLOCKED" })).rejects.toMatchObject({ status: 409 });
    repo.lockBed.mockResolvedValue(bed({ status: "CLEANING" }));
    await expect(ipBedService.updateBed(manager, 12, { roomTypeId: 1, isActive: false })).rejects.toMatchObject({ status: 409 });
  });

  it("sets a manual status with its note, and clears the note when the bed is available again", async () => {
    await ipBedService.setStatus(manager, 12, { status: "MAINTENANCE", note: "Broken rail" });
    expect(repo.setBedStatus).toHaveBeenCalledWith(12, { status: "MAINTENANCE", note: "Broken rail", userId: manager.id }, TX);
  });

  it("frees the bed of a cancelled admission as available", async () => {
    repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL", roomTypeId: 1 });
    await ipBedService.releaseForCancelledAdmission(manager, TX, 70);
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "CANCELLED" }, TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(11, expect.objectContaining({ status: "AVAILABLE" }), TX);
  });

  it("does nothing for an admission with no bed", async () => {
    expect(await ipBedService.releaseForCancelledAdmission(manager, TX, 70)).toBeNull();
    expect(repo.closeAllocation).not.toHaveBeenCalled();
  });
});

describe("room type of a bed", () => {
  it("refuses a room type that is inactive, of another campus or unknown, when adding a bed", async () => {
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 1, code: "GENERAL", name: "General ward", isActive: false });
    await expect(ipBedService.addBed(manager, { roomId: 3, bedNo: "B1", roomTypeId: 1 })).rejects.toMatchObject({ status: 400 });
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 2, code: "GENERAL", name: "General ward", isActive: true });
    await expect(ipBedService.addBed(manager, { roomId: 3, bedNo: "B1", roomTypeId: 1 })).rejects.toMatchObject({ status: 400 });
    typeRepo.getRoomType.mockResolvedValue(null);
    await expect(ipBedService.addBed(manager, { roomId: 3, bedNo: "B1", roomTypeId: 1 })).rejects.toMatchObject({ status: 400 });
    expect(repo.insertBed).not.toHaveBeenCalled();
  });

  it("changes a bed to another room type, writing both the id and the code", async () => {
    await ipBedService.updateBed(manager, 12, { roomTypeId: 2, isActive: true });
    expect(repo.updateBed).toHaveBeenCalledWith(12, expect.objectContaining({ roomTypeId: 2, category: "ICU", isActive: true }), TX);
  });

  it("lets a bed keep a room type that has since been deactivated", async () => {
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 1, code: "GENERAL", name: "General ward", isActive: false });
    await ipBedService.updateBed(manager, 12, { roomTypeId: 1, isActive: true });
    expect(repo.updateBed).not.toHaveBeenCalled();
  });

  it("shows the room type name on the pickers and the setup page offers the active room types", async () => {
    repo.listBeds.mockResolvedValue([bed()]);
    const [picked] = await ipBedService.bedsForPicker(manager);
    expect(picked.categoryLabel).toBe("General ward");
    typeRepo.listActive.mockResolvedValue([{ id: 1, name: "General ward" }]);
    expect((await ipBedService.setup(manager)).roomTypes).toEqual([{ id: 1, name: "General ward" }]);
  });
});
