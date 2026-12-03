import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { forAdmission: vi.fn() } }));
vi.mock("@/features/ip-room-rent/repositories/roomRentRepository", () => ({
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
  insertCharge: vi.fn(),
  getChargeForUpdate: vi.fn(),
  cancelCharge: vi.fn(),
  setDiscount: vi.fn(),
  listStandingWithRent: vi.fn(),
  getAdmissionForRent: vi.fn(),
}));

const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const repo = await import("@/features/ip-room-rent/repositories/roomRentRepository");
const { auditService } = await import("@/services/auditService");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");

const ALL = ["IP.ROOMRENT.ACCESS", "IP.ROOMRENT.VIEW", "IP.ROOMRENT.ADD", "IP.ROOMRENT.EDIT", "IP.ROOMRENT.CANCEL.ADD", "IP.RENTTARIFF.ACCESS", "IP.RENTTARIFF.VIEW", "IP.RENTTARIFF.ADD", "IP.RENTTARIFF.EDIT"];
const manager = makeActor({ id: 80, permissions: ALL });

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);
const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: daysAgo(3).toISOString(), insuranceType: "CASH", ...extra });
const tariff = (extra = {}) => ({ id: 5, itemCode: "GENERAL", bedId: null, payer: "ALL", rate: "1000.00", effectiveFrom: "2020-01-01", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForRent.mockResolvedValue(admission());
  repo.listTariffs.mockResolvedValue([tariff()]);
  repo.listAddons.mockResolvedValue([]);
  repo.listChargeKeys.mockResolvedValue(new Set());
  repo.getBasis.mockResolvedValue({ policy: "CALENDAR_DAY", cutoffTime: "12:00" });
  repo.insertCharge.mockResolvedValue(true);
  repo.insertTariff.mockResolvedValue(5);
  ipBedService.forAdmission.mockResolvedValue({ stays: [{ bedId: 1, category: "GENERAL", allocatedAt: daysAgo(2).toISOString(), releasedAt: null, roomName: "Room 1", bedNo: "B1" }] });
});

authorizationCases({ name: "roomRentService.generateFor", right: "IP.ROOMRENT.ADD", call: (a) => roomRentService.generateFor(a, 70), untouched: () => expect(repo.insertCharge).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.addTariff", right: "IP.RENTTARIFF.ADD", call: (a) => roomRentService.addTariff(a, { itemCode: "GENERAL", bedId: null, payer: "ALL", rate: "1000", effectiveFrom: "2026-12-01" }), untouched: () => expect(repo.insertTariff).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.updatePolicy", right: "IP.RENTTARIFF.EDIT", call: (a) => roomRentService.updatePolicy(a, { policy: "HOURS_24", cutoffTime: "12:00" }), untouched: () => expect(repo.upsertSettings).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.cancelCharge", right: "IP.ROOMRENT.CANCEL.ADD", call: (a) => { repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" }); repo.cancelCharge.mockResolvedValue(true); return roomRentService.cancelCharge(a, 9, { reason: "Wrong bed" }); }, untouched: () => expect(repo.cancelCharge).not.toHaveBeenCalled() });
authorizationCases({ name: "roomRentService.discountCharge", right: "IP.ROOMRENT.EDIT", call: (a) => { repo.getChargeForUpdate.mockResolvedValue({ id: 9, campusId: 1, admissionId: 70, status: "ACTIVE", amount: "2500.00", netAmount: "2500.00", discountAmount: "0.00", chargeDate: "2026-12-01" }); repo.setDiscount.mockResolvedValue(true); return roomRentService.discountCharge(a, 9, { type: "PERCENT", value: "10", reason: "Staff" }); }, untouched: () => expect(repo.setDiscount).not.toHaveBeenCalled() });

describe("generateFor", () => {
  it("writes a line for each day not charged yet, at the rate in force, and audits", async () => {
    const result = await roomRentService.generateFor(manager, 70);
    expect(result.added).toBeGreaterThanOrEqual(3);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, kind: "ROOM", itemCode: "GENERAL", rate: "1000.00", amount: "1000.00", tariffId: 5, createdBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "ROOM_RENT_GENERATED" }), TX);
  });

  it("never charges a period twice: keys already charged (even cancelled ones) are skipped", async () => {
    const first = await roomRentService.generateFor(manager, 70);
    const keys = repo.insertCharge.mock.calls.map((c) => c[0].periodKey);
    vi.clearAllMocks();
    repo.getAdmissionForRent.mockResolvedValue(admission());
    repo.listTariffs.mockResolvedValue([tariff()]);
    repo.listAddons.mockResolvedValue([]);
    repo.getBasis.mockResolvedValue({ policy: "CALENDAR_DAY", cutoffTime: "12:00" });
    repo.listChargeKeys.mockResolvedValue(new Set(keys));
    ipBedService.forAdmission.mockResolvedValue({ stays: [{ bedId: 1, category: "GENERAL", allocatedAt: daysAgo(2).toISOString(), releasedAt: null, roomName: "Room 1", bedNo: "B1" }] });
    expect((await roomRentService.generateFor(manager, 70)).added).toBe(0);
    expect(first.added).toBe(keys.length);
    expect(repo.insertCharge).not.toHaveBeenCalled();
  });

  it("reports the periods that have no rate instead of charging them", async () => {
    repo.listTariffs.mockResolvedValue([]);
    const result = await roomRentService.generateFor(manager, 70);
    expect(result.added).toBe(0);
    expect(result.missing.length).toBeGreaterThan(0);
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
    repo.listTariffs.mockResolvedValue([tariff(), tariff({ id: 6, itemCode: "ISOLATION", rate: "500.00" })]);
    await roomRentService.generateFor(manager, 70);
    expect(repo.insertCharge).toHaveBeenCalledWith(expect.objectContaining({ kind: "ADDON", itemCode: "ISOLATION", rate: "500.00" }), TX);
  });
});

describe("tariff and charge lines", () => {
  it("a bed-wise rate needs a bed of that category; a repeated date is a 409", async () => {
    repo.getBedOfCampus.mockResolvedValue({ id: 7, category: "ICU" });
    await expect(roomRentService.addTariff(manager, { itemCode: "GENERAL", bedId: 7, payer: "ALL", rate: "1500", effectiveFrom: "2026-12-01" })).rejects.toThrow(/bed of that category/);
    repo.insertTariff.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(roomRentService.addTariff(manager, { itemCode: "GENERAL", bedId: null, payer: "ALL", rate: "1500", effectiveFrom: "2026-12-01" })).rejects.toMatchObject({ status: 409 });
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
