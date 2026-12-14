import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { forAdmission: vi.fn() } }));
vi.mock("@/features/ip-room-type/repositories/ipRoomTypeRepository", () => ({ getRoomType: vi.fn(), activeCategoryIds: vi.fn(), listActive: vi.fn(), listCategories: vi.fn() }));
vi.mock("@/features/ip-room-rent/repositories/roomRentRepository", () => ({
  listRoomTypeRates: vi.fn(),
  insertRoomTypeRate: vi.fn(),
  getRoomRentCategoryId: vi.fn(),
  listTariffs: vi.fn(),
  insertTariff: vi.fn(),
  getBedOfCampus: vi.fn(),
  listBedChoices: vi.fn(),
  getSettings: vi.fn(),
  upsertSettings: vi.fn(),
  getBasis: vi.fn(),
  insertBasis: vi.fn(),
  listAddons: vi.fn(),
  insertAddon: vi.fn(),
  stopAddon: vi.fn(),
  listCharges: vi.fn(),
  listChargeKeys: vi.fn(),
  listActiveRoomLines: vi.fn(),
  insertCharge: vi.fn(),
  getChargeForUpdate: vi.fn(),
  cancelCharge: vi.fn(),
  setDiscount: vi.fn(),
  listStandingWithRent: vi.fn(),
  getAdmissionForRent: vi.fn(),
}));

const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const repo = await import("@/features/ip-room-rent/repositories/roomRentRepository");
const typeRepo = await import("@/features/ip-room-type/repositories/ipRoomTypeRepository");
const { auditService } = await import("@/services/auditService");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");

const ALL = ["IP.ROOMRENT.ACCESS", "IP.ROOMRENT.VIEW", "IP.ROOMRENT.ADD", "IP.ROOMRENT.EDIT", "IP.ROOMRENT.CANCEL.ADD", "IP.RENTTARIFF.ACCESS", "IP.RENTTARIFF.VIEW", "IP.RENTTARIFF.ADD", "IP.RENTTARIFF.EDIT"];
const manager = makeActor({ id: 80, permissions: ALL });

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);
const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: daysAgo(3).toISOString(), insuranceType: "CASH", ...extra });
const tariff = (extra = {}) => ({ id: 6, itemCode: "ISOLATION", bedId: null, payer: "ALL", rate: "500.00", effectiveFrom: "2020-01-01", ...extra });
const ROOM_RENT = 79;
const NURSING = 80;
const rate = (extra = {}) => ({ id: 5, roomTypeId: 1, roomTypeName: "General ward", categoryId: ROOM_RENT, categoryName: "Room rent", bedId: null, payer: "ALL", dayRate: "1000.00", hourlyRate: "0.00", effectiveFrom: "2020-01-01", ...extra });
const stay = (extra = {}) => ({ bedId: 1, category: "GENERAL", roomTypeId: 1, roomTypeName: "General ward", allocatedAt: daysAgo(2).toISOString(), releasedAt: null, roomName: "Room 1", bedNo: "B1", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForRent.mockResolvedValue(admission());
  repo.listTariffs.mockResolvedValue([]);
  repo.listRoomTypeRates.mockResolvedValue([rate()]);
  repo.getRoomRentCategoryId.mockResolvedValue(ROOM_RENT);
  repo.listAddons.mockResolvedValue([]);
  repo.listChargeKeys.mockResolvedValue(new Set());
  repo.getBasis.mockResolvedValue({ policy: "CALENDAR_DAY", cutoffTime: "12:00" });
  repo.insertCharge.mockResolvedValue(true);
  repo.insertTariff.mockResolvedValue(5);
  ipBedService.forAdmission.mockResolvedValue({ stays: [stay()] });
});

authorizationCases({ name: "roomRentService.generateFor", right: "IP.ROOMRENT.ADD", call: (a) => roomRentService.generateFor(a, 70), untouched: () => expect(repo.insertCharge).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.addTariff", right: "IP.RENTTARIFF.ADD", call: (a) => roomRentService.addTariff(a, { kind: "ADDON", addonCode: "EXTRA_BED", payer: "ALL", dayRate: "300", effectiveFrom: "2026-12-01" }), untouched: () => expect(repo.insertTariff).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.updatePolicy", right: "IP.RENTTARIFF.EDIT", call: (a) => roomRentService.updatePolicy(a, { policy: "HOURS_24", cutoffTime: "12:00" }), untouched: () => expect(repo.upsertSettings).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.cancelCharge", right: "IP.ROOMRENT.CANCEL.ADD", call: (a) => { repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" }); repo.cancelCharge.mockResolvedValue(true); return roomRentService.cancelCharge(a, 9, { reason: "Wrong bed" }); }, untouched: () => expect(repo.cancelCharge).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.discountCharge", right: "IP.ROOMRENT.EDIT", call: (a) => { repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" }); repo.setDiscount.mockResolvedValue(true); return roomRentService.discountCharge(a, 9, { type: "PERCENT", value: "10", reason: "Staff" }); }, untouched: () => expect(repo.setDiscount).not.toHaveBeenCalled() });

describe("generateFor", () => {
  it("writes a line for each day not charged yet, at the rate in force, and audits", async () => {
    const result = await roomRentService.generateFor(manager, 70);
    expect(result.added).toBeGreaterThanOrEqual(3);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, kind: "ROOM", itemCode: "GENERAL", roomTypeId: 1, categoryId: ROOM_RENT, rate: "1000.00", amount: "1000.00", rateId: 5, createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ROOM_RENT_GENERATED" }), TX);
  });

  it("never charges a period twice: keys already charged (even cancelled ones) are skipped", async () => {
    const first = await roomRentService.generateFor(manager, 70);
    const keys = repo.insertCharge.mock.calls.map((c) => c[0].periodKey);
    vi.clearAllMocks();
    repo.getAdmissionForRent.mockResolvedValue(admission());
    repo.listTariffs.mockResolvedValue([]);
    repo.listRoomTypeRates.mockResolvedValue([rate()]);
    repo.getRoomRentCategoryId.mockResolvedValue(ROOM_RENT);
    repo.listAddons.mockResolvedValue([]);
    repo.getBasis.mockResolvedValue({ policy: "CALENDAR_DAY", cutoffTime: "12:00" });
    repo.listChargeKeys.mockResolvedValue(new Set(keys));
    ipBedService.forAdmission.mockResolvedValue({ stays: [stay()] });
    expect((await roomRentService.generateFor(manager, 70)).added).toBe(0);
    expect(first.added).toBe(keys.length);
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("reports the periods that have no room-rent rate instead of charging them", async () => {
    repo.listRoomTypeRates.mockResolvedValue([]);
    const result = await roomRentService.generateFor(manager, 70);
    expect(result.added).toBe(0);
    expect(result.missing.length).toBeGreaterThan(0);
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("charges another head as its own line with its own key; the room-rent head keeps the old key", async () => {
    repo.listRoomTypeRates.mockResolvedValue([rate(), rate({ id: 7, categoryId: NURSING, categoryName: "Nursing service", dayRate: "700.00" })]);
    await roomRentService.generateFor(manager, 70);
    const lines = repo.insertCharge.mock.calls.map((c) => c[0]);
    const nursing = lines.filter((l) => l.categoryId === NURSING);
    const room = lines.filter((l) => l.categoryId === ROOM_RENT);
    expect(nursing.length).toBe(room.length);
    expect(nursing.every((l) => l.periodKey.endsWith("#80") && l.amount === "700.00" && l.rateId === 7)).toBe(true);
    expect(room.every((l) => !l.periodKey.includes("#"))).toBe(true);
    expect(nursing[0].description).toContain("Nursing service");
  });

  it("charges no line for a head with a zero rate or a rate that has not started, and does not report it as missing", async () => {
    repo.listRoomTypeRates.mockResolvedValue([rate(), rate({ id: 7, categoryId: NURSING, dayRate: "0.00" }), rate({ id: 8, categoryId: 81, dayRate: "50.00", effectiveFrom: "2999-01-01" })]);
    const result = await roomRentService.generateFor(manager, 70);
    expect(repo.insertCharge.mock.calls.every((c) => c[0].categoryId === ROOM_RENT)).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it("refuses to work out room rent when the campus has no room-rent head", async () => {
    repo.getRoomRentCategoryId.mockResolvedValue(null);
    await expect(roomRentService.generateFor(manager, 70)).rejects.toThrow(/room rent head/);
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("takes the policy from the setting at the first generation and keeps it", async () => {
    repo.getBasis.mockResolvedValue(null);
    repo.getSettings.mockResolvedValue({ policy: "HOURS_24", cutoffTime: "12:00" });
    await roomRentService.generateFor(manager, 70);
    expect(repo.insertBasis).toHaveBeenCalledWith(70, { policy: "HOURS_24", cutoffTime: "12:00" }, TX);
  });

  it("refuses an admission that does not stand, and one of another campus", async () => {
    repo.getAdmissionForRent.mockResolvedValue(admission({ status: "CANCELLED" }));
    await expect(roomRentService.generateFor(manager, 70)).rejects.toThrow(/stands/);
    repo.getAdmissionForRent.mockResolvedValue(admission({ campusId: 2 }));
    await expect(roomRentService.generateFor(manager, 70)).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND" });
  });

  it("charges an add-on per day with its own rate", async () => {
    repo.listAddons.mockResolvedValue([{ id: 1, code: "ISOLATION", fromDate: daysAgo(1).toISOString().slice(0, 10), toDate: null }]);
    repo.listTariffs.mockResolvedValue([tariff()]);
    await roomRentService.generateFor(manager, 70);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ kind: "ADDON", itemCode: "ISOLATION", rate: "500.00", tariffId: 6 }), TX);
  });
});

describe("tariff and charge lines", () => {
  const roomInput = (extra = {}) => ({ kind: "ROOM", roomTypeId: 1, categoryId: NURSING, bedId: null, payer: "ALL", dayRate: "700", hourlyRate: "", effectiveFrom: "2026-12-10", ...extra });
  beforeEach(() => {
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 1, code: "GENERAL", name: "General ward", isActive: true });
    typeRepo.activeCategoryIds.mockResolvedValue([NURSING]);
    repo.insertRoomTypeRate.mockResolvedValue(21);
  });

  it("writes a room type rate for a head, with the audit", async () => {
    expect(await roomRentService.addTariff(manager, roomInput())).toEqual({ id: 21 });
    expect(repo.insertRoomTypeRate).toHaveBeenCalledWith(expect.objectContaining({ roomTypeId: 1, categoryId: NURSING, dayRate: "700.00", hourlyRate: "0.00", payer: "ALL", campusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ROOM_TARIFF_ADDED", entityType: "room_type_rates", entityId: 21 }), TX);
  });

  it("writes an add-on rate to the add-on tariff", async () => {
    repo.insertTariff.mockResolvedValue(8);
    await roomRentService.addTariff(manager, { kind: "ADDON", addonCode: "EXTRA_BED", payer: "ALL", dayRate: "300", effectiveFrom: "2026-12-10" });
    expect(repo.insertTariff).toHaveBeenCalledWith(expect.objectContaining({ itemCode: "EXTRA_BED", rate: "300.00", bedId: null }), TX);
    expect(repo.insertRoomTypeRate).not.toHaveBeenCalled();
  });

  it("a bed-wise rate needs a bed of that room type; an inactive type or head is refused; a repeated date is a 409", async () => {
    repo.getBedOfCampus.mockResolvedValue({ id: 7, roomTypeId: 2 });
    await expect(roomRentService.addTariff(manager, roomInput({ bedId: 7 }))).rejects.toThrow(/bed of that room type/);
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 1, code: "GENERAL", name: "General ward", isActive: false });
    await expect(roomRentService.addTariff(manager, roomInput())).rejects.toThrow(/active room type/);
    typeRepo.getRoomType.mockResolvedValue({ id: 1, campusId: 1, code: "GENERAL", name: "General ward", isActive: true });
    typeRepo.activeCategoryIds.mockResolvedValue([]);
    await expect(roomRentService.addTariff(manager, roomInput())).rejects.toThrow(/procedure category/);
    typeRepo.activeCategoryIds.mockResolvedValue([NURSING]);
    repo.insertRoomTypeRate.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(roomRentService.addTariff(manager, roomInput())).rejects.toMatchObject({ status: 409 });
  });

  it("cancels a line with the reason and gives a discount with its reason, both audited", async () => {
    repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" });
    repo.cancelCharge.mockResolvedValue(true);
    repo.setDiscount.mockResolvedValue(true);
    await roomRentService.cancelCharge(manager, 9, { reason: "Wrong bed" });
    expect(repo.cancelCharge).toHaveBeenCalledWith(9, { userId: manager.id, reason: "Wrong bed" }, TX);
    await roomRentService.discountCharge(manager, 9, { type: "PERCENT", value: "10", reason: "Staff" });
    expect(repo.setDiscount).toHaveBeenCalledWith(9, { discountAmount: "250.00", reason: "Staff", netAmount: "2250.00" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ROOM_CHARGE_DISCOUNTED" }), TX);
  });

  it("refuses a discount on a cancelled line or above the charge", async () => {
    repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "CANCELLED", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" });
    await expect(roomRentService.discountCharge(manager, 9, { type: "PERCENT", value: "10", reason: "Staff" })).rejects.toThrow(/cancelled/);
    repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" });
    await expect(roomRentService.discountCharge(manager, 9, { type: "AMOUNT", value: "3000", reason: "Staff" })).rejects.toThrow(/more than the charge/);
  });

  it("totals only the lines that stand", async () => {
    repo.listCharges.mockResolvedValue([
      { id: 1, status: "ACTIVE", amount: "1000.00", discountAmount: "100.00", netAmount: "900.00" },
      { id: 2, status: "CANCELLED", amount: "1000.00", discountAmount: "0.00", netAmount: "1000.00" },
    ]);
    const data = await roomRentService.forAdmission(manager, 70);
    expect(data.totals).toEqual({ gross: "1000.00", discount: "100.00", net: "900.00" });
  });
});

describe("repricing after a room shift", () => {
  const clinicDay = (offset) => new Date(Date.now() + 5.5 * 3600 * 1000 + offset * 86_400_000).toISOString().slice(0, 10);
  const today = clinicDay(0);
  const keysOfThreeDays = () => new Set([`D${clinicDay(-2)}`, `D${clinicDay(-1)}`, `D${today}`]);
  const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
  const shifted = [stay({ allocatedAt: daysAgo(2).toISOString(), releasedAt: hoursAgo(1) }), stay({ bedId: 2, roomTypeId: 2, roomTypeName: "ICU", category: "ICU", allocatedAt: hoursAgo(1), releasedAt: null, roomName: "ICU", bedNo: "I1" })];
  const line = (extra = {}) => ({ id: 21, periodKey: `D${today}`, chargeDate: today, bedId: 1, roomTypeId: 1, fraction: 1, amount: "1000.00", discountAmount: "0.00", netAmount: "1000.00", description: "General ward", ...extra });
  const run = (extra = {}) => roomRentService.repriceInTransaction(manager, TX, 70, { stays: shifted, fromDate: today, ...extra });

  beforeEach(() => {
    repo.listRoomTypeRates.mockResolvedValue([rate(), rate({ id: 6, roomTypeId: 2, roomTypeName: "ICU", dayRate: "2500.00" })]);
    repo.listChargeKeys.mockResolvedValue(keysOfThreeDays());
    repo.listActiveRoomLines.mockResolvedValue([line()]);
    repo.cancelCharge.mockResolvedValue(true);
  });

  it("cancels the line of the old room with the reason and writes the new room's line under a suffixed key", async () => {
    const r = await run();
    expect(repo.cancelCharge).toHaveBeenCalledWith(21, { userId: manager.id, reason: "Room shift" }, TX);
    expect(repo.insertCharge).toHaveBeenCalledTimes(1);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ periodKey: `D${today}~1`, chargeDate: today, bedId: 2, roomTypeId: 2, amount: "2500.00", kind: "ROOM" }), TX);
    expect(r.replaced).toEqual([expect.objectContaining({ chargeDate: today, oldAmount: "1000.00", newAmount: "2500.00" })]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ROOM_RENT_REPRICED" }), TX);
  });

  it("leaves a line that is already in the right room", async () => {
    repo.listActiveRoomLines.mockResolvedValue([line({ bedId: 2, roomTypeId: 2, amount: "2500.00", netAmount: "2500.00" })]);
    const r = await run();
    expect(r.replaced).toEqual([]);
    expect(repo.cancelCharge).not.toHaveBeenCalled();
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("a second shift on the same day replaces the ~1 line with a ~2 line", async () => {
    repo.listChargeKeys.mockResolvedValue(new Set([...keysOfThreeDays(), `D${today}~1`]));
    repo.listActiveRoomLines.mockResolvedValue([line({ id: 22, periodKey: `D${today}~1`, bedId: 2, roomTypeId: 2, amount: "2500.00", netAmount: "2500.00" })]);
    const back = [...shifted.map((s, i) => (i === 1 ? { ...s, releasedAt: hoursAgo(0.5) } : s)), stay({ bedId: 3, allocatedAt: hoursAgo(0.5), releasedAt: null, bedNo: "B3" })];
    await run({ stays: back });
    expect(repo.cancelCharge).toHaveBeenCalledWith(22, expect.objectContaining({ reason: "Room shift" }), TX);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ periodKey: `D${today}~2`, bedId: 3, roomTypeId: 1, amount: "1000.00" }), TX);
  });

  it("refuses when the new room has no rate, changing nothing", async () => {
    repo.listRoomTypeRates.mockResolvedValue([rate()]);
    await expect(run()).rejects.toThrow(/no rate is in force/);
    expect(repo.cancelCharge).not.toHaveBeenCalled();
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("the preview writes nothing and shows the same replacement", async () => {
    const r = await roomRentService.previewReprice(manager, 70, { stays: shifted, fromDate: today });
    expect(r.replaced).toEqual([expect.objectContaining({ chargeDate: today, oldAmount: "1000.00", newAmount: "2500.00" })]);
    expect(repo.cancelCharge).not.toHaveBeenCalled();
    expect(repo.insertCharge).not.toHaveBeenCalled();
    expect(repo.insertBasis).not.toHaveBeenCalled();
  });
});

describe("editRate", () => {
  const charge = (extra = {}) => ({ id: 5, campusId: 1, admissionId: 70, status: "ACTIVE", periodKey: "D2026-12-03", chargeDate: "2026-12-03", kind: "ROOM", itemCode: "R1:2", fraction: 0.5, rate: "1000.00", amount: "500.00", discountAmount: "0.00", description: "General ward", ...extra });

  it("cancels the old line and adds one of the same period with the new rate", async () => {
    repo.getChargeForUpdate.mockResolvedValue(charge());
    repo.cancelCharge.mockResolvedValue(true);
    repo.insertCharge.mockResolvedValue(true);
    repo.listChargeKeys.mockResolvedValue(new Set(["D2026-12-03"]));
    await roomRentService.editRate(manager, 5, { rate: "1200", reason: "Agreed rate" });
    expect(repo.cancelCharge).toHaveBeenCalledWith(5, { userId: manager.id, reason: "Agreed rate" }, TX);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ periodKey: "D2026-12-03~1", rate: "1200", amount: "600.00" }), TX);
  });

  it("refuses a cancelled line and one whose discount is above the new charge", async () => {
    repo.getChargeForUpdate.mockResolvedValue(charge({ status: "CANCELLED" }));
    await expect(roomRentService.editRate(manager, 5, { rate: "1200", reason: "Agreed rate" })).rejects.toThrow("cancelled line");
    repo.getChargeForUpdate.mockResolvedValue(charge({ discountAmount: "400.00" }));
    await expect(roomRentService.editRate(manager, 5, { rate: "600", reason: "Agreed rate" })).rejects.toThrow("discount");
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });
});
