import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { forAdmission: vi.fn(), availableForShift: vi.fn(), shiftInTransaction: vi.fn() } }));
vi.mock("@/features/ip-discharge/repositories/ipDischargeRepository", () => ({ getLive: vi.fn() }));
vi.mock("@/features/ip-room-rent/services/roomRentService", () => ({ roomRentService: { dayRates: vi.fn(), previewReprice: vi.fn(), repriceInTransaction: vi.fn() } }));
vi.mock("@/features/ip-room-shift/repositories/ipRoomShiftRepository", () => ({ findByNumber: vi.fn() }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const discharges = await import("@/features/ip-discharge/repositories/ipDischargeRepository");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");
const repo = await import("@/features/ip-room-shift/repositories/ipRoomShiftRepository");
const { auditService } = await import("@/services/auditService");
const { ipRoomShiftService } = await import("@/features/ip-room-shift/services/ipRoomShiftService");

const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000);
const ymd = (d) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const hm = (d) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16);
const desk = makeActor({ id: 98, permissions: ["IP.ROOMSHIFT.VIEW", "IP.ROOMSHIFT.ADD"] });
const input = { admissionId: 70, bedId: 12, reason: "Needs ICU care" };
const current = { id: 5, bedId: 11, roomTypeId: 1, roomTypeName: "General ward", category: "GENERAL", roomName: "Room 1", bedNo: "A1", allocatedAt: hoursAgo(30).toISOString(), releasedAt: null };
const moved = { allocationId: 900, from: { id: 11, label: "Main / First / Room 1 · bed A1" }, to: { id: 12, roomTypeId: 2, roomTypeName: "ICU", category: "ICU", roomName: "ICU", bedNo: "I1", label: "Main / First / ICU · bed I1" } };
const order = (fn) => fn.mock.invocationCallOrder[0];

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue({ id: 70, campusId: 1, status: "ADMITTED", ipNo: "IP000001" });
  discharges.getLive.mockResolvedValue(null);
  ipBedService.forAdmission.mockResolvedValue({ current, stays: [current] });
  ipBedService.shiftInTransaction.mockResolvedValue(moved);
  ipBedService.availableForShift.mockResolvedValue([moved.to]);
  roomRentService.repriceInTransaction.mockResolvedValue({ replaced: [{ chargeDate: "2026-12-10", oldAmount: "1000.00", newAmount: "2500.00" }], missing: [], added: 0 });
  roomRentService.previewReprice.mockResolvedValue({ replaced: [{ chargeDate: "2026-12-10", oldAmount: "1000.00", newAmount: "2500.00" }], missing: [], added: 0 });
  roomRentService.dayRates.mockResolvedValue({ 11: "1000.00", 12: "2500.00" });
  repo.findByNumber.mockResolvedValue({ admissionId: 70, ipNo: "IP000001", insuranceType: "CASH" });
});

authorizationCases({ name: "ipRoomShiftService.save", right: "IP.ROOMSHIFT.ADD", call: (a) => ipRoomShiftService.save(a, input), untouched: () => expect(ipBedService.shiftInTransaction).not.toHaveBeenCalled() });
authorizationCases({ name: "ipRoomShiftService.byNumber", right: "IP.ROOMSHIFT.VIEW", call: (a) => ipRoomShiftService.byNumber(a, "IP000001"), untouched: () => expect(repo.findByNumber).not.toHaveBeenCalled() });

describe("save", () => {
  it("moves the bed, then reprices the rent from the day of the shift, and audits", async () => {
    const r = await ipRoomShiftService.save(desk, input);
    expect(r).toMatchObject({ allocationId: 900, replaced: 1, change: { was: "1000.00", now: "2500.00", diff: "1500.00" } });
    expect(order(ipBedService.shiftInTransaction)).toBeLessThan(order(roomRentService.repriceInTransaction));
    const stays = roomRentService.repriceInTransaction.mock.calls[0][3].stays;
    expect(stays.map((s) => [s.bedId, s.releasedAt === null])).toEqual([[11, false], [12, true]]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ROOM_SHIFTED" }), expect.anything());
  });

  it("a shift dated before today needs the back-date right, and writes nothing without it", async () => {
    const past = hoursAgo(26);
    const dated = { ...input, shiftedDate: ymd(past), shiftedTime: hm(past) };
    await expect(ipRoomShiftService.save(desk, dated)).rejects.toMatchObject({ status: 403 });
    expect(ipBedService.shiftInTransaction).not.toHaveBeenCalled();
    const boss = makeActor({ id: 99, permissions: ["IP.ROOMSHIFT.ADD", "IP.ROOMSHIFT.BACKDATE.ADD"] });
    await ipRoomShiftService.save(boss, dated);
    expect(roomRentService.repriceInTransaction).toHaveBeenCalledWith(boss, expect.anything(), 70, expect.objectContaining({ fromDate: ymd(past) }));
  });

  it("refuses a patient who is not admitted or whose discharge entry is made, writing nothing", async () => {
    discharges.getLive.mockResolvedValue({ id: 3, status: "INITIATED" });
    await expect(ipRoomShiftService.save(desk, input)).rejects.toThrow(/discharge entry is made/);
    discharges.getLive.mockResolvedValue(null);
    ipAdmissionService.admissionForDischarge.mockResolvedValue({ id: 70, campusId: 1, status: "DISCHARGED" });
    await expect(ipRoomShiftService.save(desk, input)).rejects.toThrow(/admitted/);
    expect(ipBedService.shiftInTransaction).not.toHaveBeenCalled();
  });

  it("a refused repricing (no rate) fails the whole save, so the bed move is not committed", async () => {
    roomRentService.repriceInTransaction.mockRejectedValue(Object.assign(new Error("no rate"), { code: "VALIDATION_ERROR" }));
    await expect(ipRoomShiftService.save(desk, input)).rejects.toThrow("no rate");
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("byNumber", () => {
  it("shows the beds with their day rate and no preview until a bed is chosen", async () => {
    const r = await ipRoomShiftService.byNumber(desk, " ip000001 ");
    expect(repo.findByNumber).toHaveBeenCalledWith(1, "IP000001");
    expect(r).toMatchObject({ found: true, state: "OPEN", current: { dayRate: "1000.00" }, preview: null });
    expect(r.beds).toEqual([expect.objectContaining({ id: 12, dayRate: "2500.00" })]);
    expect(roomRentService.previewReprice).not.toHaveBeenCalled();
  });

  it("previews the rent effect of a chosen bed and time, writing nothing", async () => {
    const r = await ipRoomShiftService.byNumber(desk, "IP000001", { bedId: 12 });
    expect(r.preview).toMatchObject({ change: { diff: "1500.00" }, needsBackdate: false });
    expect(r.previewError).toBeNull();
    expect(roomRentService.repriceInTransaction).not.toHaveBeenCalled();
  });

  it("says why a preview cannot be made: a bed not free, a time in the future", async () => {
    expect((await ipRoomShiftService.byNumber(desk, "IP000001", { bedId: 99 })).previewError).toMatch(/not available/);
    const later = new Date(Date.now() + 5 * 3_600_000);
    expect((await ipRoomShiftService.byNumber(desk, "IP000001", { bedId: 12, shiftedDate: ymd(later), shiftedTime: hm(later) })).previewError).toMatch(/future/);
  });

  it("closes the screen when there is no bed or a discharge entry is made", async () => {
    discharges.getLive.mockResolvedValue({ id: 3, status: "INITIATED" });
    expect(await ipRoomShiftService.byNumber(desk, "IP000001")).toMatchObject({ state: "DISCHARGING" });
    ipBedService.forAdmission.mockResolvedValue({ current: null, stays: [] });
    expect(await ipRoomShiftService.byNumber(desk, "IP000001")).toMatchObject({ state: "NO_BED" });
  });
});
