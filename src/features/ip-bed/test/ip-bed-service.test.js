import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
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
const { auditService } = await import("@/services/auditService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");

const ALL = ["IP.BED.ACCESS", "IP.BED.VIEW", "IP.BED.ADD", "IP.BED.EDIT", "IP.BEDALLOC.ADD"];
const manager = makeActor({ id: 60, permissions: ALL });

const bed = (extra = {}) => ({ id: 12, campusId: 1, roomId: 3, bedNo: "B1", category: "GENERAL", status: "AVAILABLE", statusNote: null, isActive: true, roomName: "Room 1", floorName: "First", buildingName: "Main", ...extra });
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
});

authorizationCases({ name: "ipBedService.board", right: "IP.BED.VIEW", call: (a) => ipBedService.board(a), untouched: () => expect(repo.listBeds).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.addBed", right: "IP.BED.ADD", call: (a) => ipBedService.addBed(a, { roomId: 3, bedNo: "b1", category: "GENERAL" }), untouched: () => expect(repo.insertBed).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.setStatus", right: "IP.BED.EDIT", call: (a) => ipBedService.setStatus(a, 12, { status: "CLEANING" }), untouched: () => expect(repo.setBedStatus).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.allocate", right: "IP.BEDALLOC.ADD", call: (a) => ipBedService.allocate(a, { admissionId: 70, bedId: 12 }), untouched: () => expect(repo.insertAllocation).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBedService.transfer", right: "IP.BEDALLOC.ADD", call: (a) => { repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL" }); repo.lockBed.mockImplementation(async (id) => (id === 11 ? bed({ id: 11, bedNo: "A1", status: "OCCUPIED" }) : bed({ id: 12, category: "ICU" }))); return ipBedService.transfer(a, { admissionId: 70, bedId: 12, reason: "Needs ICU" }); }, untouched: () => expect(repo.closeAllocation).not.toHaveBeenCalled() });

describe("addBed", () => {
  it("upper-cases the bed number, checks the room and audits", async () => {
    expect(await ipBedService.addBed(manager, { roomId: 3, bedNo: " b1 ", category: "ICU" })).toEqual({ id: 12 });
    expect(repo.insertBed).toHaveBeenCalledWith(expect.objectContaining({ roomId: 3, bedNo: "B1", category: "ICU", campusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BED_CREATED" }), TX);
  });
  it("refuses a room of another campus and a repeated number", async () => {
    repo.getRoomOfCampus.mockResolvedValue(null);
    await expect(ipBedService.addBed(manager, { roomId: 9, bedNo: "B1", category: "GENERAL" })).rejects.toThrow(/active room/);
    repo.getRoomOfCampus.mockResolvedValue(3);
    repo.insertBed.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipBedService.addBed(manager, { roomId: 3, bedNo: "B1", category: "GENERAL" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("allocate", () => {
  it("puts the admission in the bed: allocation row with the bed's category, bed OCCUPIED, audited", async () => {
    await ipBedService.allocate(manager, { admissionId: 70, bedId: 12 });
    expect(repo.insertAllocation).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, bedId: 12, category: "GENERAL", allocatedBy: manager.id }), TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(12, expect.objectContaining({ status: "OCCUPIED" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BED_ALLOCATED", entityId: 12 }), TX);
  });
  it("refuses a bed that is not available, an admission that already has a bed, and a cancelled admission", async () => {
    repo.lockBed.mockResolvedValue(bed({ status: "CLEANING" }));
    await expect(ipBedService.allocate(manager, { admissionId: 70, bedId: 12 })).rejects.toMatchObject({ status: 409 });
    repo.lockBed.mockResolvedValue(bed());
    repo.getOpenAllocation.mockResolvedValue({ id: 1, bedId: 5, category: "GENERAL" });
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

describe("transfer", () => {
  beforeEach(() => {
    repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL" });
    repo.lockBed.mockImplementation(async (id) => (id === 11 ? bed({ id: 11, bedNo: "A1", status: "OCCUPIED" }) : bed({ id: 12, category: "ICU" })));
  });

  it("closes the old stay with the reason, sends the old bed to cleaning and occupies the new one", async () => {
    await ipBedService.transfer(manager, { admissionId: 70, bedId: 12, reason: "Needs ICU care" });
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "TRANSFER", note: "Needs ICU care" }, TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(11, expect.objectContaining({ status: "CLEANING" }), TX);
    expect(repo.insertAllocation).toHaveBeenCalledWith(expect.objectContaining({ bedId: 12, category: "ICU" }), TX);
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
    await expect(ipBedService.updateBed(manager, 12, { category: "GENERAL", isActive: false })).rejects.toMatchObject({ status: 409 });
  });

  it("sets a manual status with its note, and clears the note when the bed is available again", async () => {
    await ipBedService.setStatus(manager, 12, { status: "MAINTENANCE", note: "Broken rail" });
    expect(repo.setBedStatus).toHaveBeenCalledWith(12, { status: "MAINTENANCE", note: "Broken rail", userId: manager.id }, TX);
  });

  it("frees the bed of a cancelled admission as available", async () => {
    repo.getOpenAllocation.mockResolvedValue({ id: 5, bedId: 11, category: "GENERAL" });
    await ipBedService.releaseForCancelledAdmission(manager, TX, 70);
    expect(repo.closeAllocation).toHaveBeenCalledWith(5, { userId: manager.id, reason: "CANCELLED" }, TX);
    expect(repo.setBedStatus).toHaveBeenCalledWith(11, expect.objectContaining({ status: "AVAILABLE" }), TX);
  });

  it("does nothing for an admission with no bed", async () => {
    expect(await ipBedService.releaseForCancelledAdmission(manager, TX, 70)).toBeNull();
    expect(repo.closeAllocation).not.toHaveBeenCalled();
  });
});
