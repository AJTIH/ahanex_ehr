import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/gst-rate/repositories/gstRateRepository", () => ({
  listRates: vi.fn(),
  getRate: vi.fn(),
  findRate: vi.fn(),
  insertRate: vi.fn(),
  updateRate: vi.fn(),
}));

const repo = await import("@/features/gst-rate/repositories/gstRateRepository");
const { auditService } = await import("@/services/auditService");
const { gstRateService } = await import("@/features/gst-rate/services/gstRateService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");
const { addDays } = await import("@/features/inventory/rules/stock-rules");

const today = todayInClinic();
const manager = makeActor({ permissions: ["INV.GSTRATE.VIEW", "INV.GSTRATE.ADD", "INV.GSTRATE.EDIT"] });
const row = (extra = {}) => ({ id: 3, campusId: 1, rate: "5.00", effectiveFrom: "2017-07-01", effectiveTo: null, isActive: true, ...extra });
// The campus's master: 0 and 5 in force; 12 retired (switched off); 18 ended yesterday; 40 starts tomorrow; 28 in force with an end date in
// the future.
const MASTER = [
  row({ id: 1, rate: "0.00" }),
  row({ id: 2, rate: "5.00" }),
  row({ id: 3, rate: "12.00", isActive: false }),
  row({ id: 4, rate: "18.00", effectiveTo: addDays(today, -1) }),
  row({ id: 5, rate: "40.00", effectiveFrom: addDays(today, 1) }),
  row({ id: 6, rate: "28.00", effectiveTo: addDays(today, 30) }),
];

beforeEach(() => {
  vi.clearAllMocks();
  repo.listRates.mockResolvedValue(MASTER);
  repo.getRate.mockResolvedValue(row());
  repo.findRate.mockResolvedValue(null);
  repo.insertRate.mockResolvedValue(9);
});

authorizationCases({ name: "gstRateService.list", right: "INV.GSTRATE.VIEW", call: (a) => gstRateService.list(a), untouched: () => expect(repo.listRates).not.toHaveBeenCalled() });
authorizationCases({ name: "gstRateService.listActive", right: "INV.GSTRATE.VIEW", call: (a) => gstRateService.listActive(a), untouched: () => expect(repo.listRates).not.toHaveBeenCalled() });
authorizationCases({ name: "gstRateService.get", right: "INV.GSTRATE.VIEW", call: (a) => gstRateService.get(a, 3), untouched: () => expect(repo.getRate).not.toHaveBeenCalled() });
authorizationCases({
  name: "gstRateService.create",
  right: "INV.GSTRATE.ADD",
  call: (a) => gstRateService.create(a, { rate: "40", effectiveFrom: today }),
  untouched: () => expect(repo.insertRate).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "gstRateService.update",
  right: "INV.GSTRATE.EDIT",
  call: (a) => gstRateService.update(a, 3, { effectiveFrom: "2017-07-01", effectiveTo: null, isActive: true }),
  untouched: () => expect(repo.updateRate).not.toHaveBeenCalled(),
});
authorizationCases({ name: "gstRateService.deactivate", right: "INV.GSTRATE.EDIT", call: (a) => gstRateService.deactivate(a, 3), untouched: () => expect(repo.updateRate).not.toHaveBeenCalled() });

describe("gstRateService.listActive", () => {
  it("lists only the rates that are switched on and in force today, as { id, rate }", async () => {
    expect(await gstRateService.listActive(manager)).toEqual([
      { id: 1, rate: "0.00" },
      { id: 2, rate: "5.00" },
      { id: 6, rate: "28.00" },
    ]);
    expect(repo.listRates).toHaveBeenCalledWith(1);
  });

  it("refuses a user without the view right with 403 and reads nothing", async () => {
    await expect(gstRateService.listActive(makeActor({ permissions: ["INV.RECEIPT.ADD"] }))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(repo.listRates).not.toHaveBeenCalled();
  });
});

describe("gstRateService.optionsFor (for another module's form, after its own permission check)", () => {
  it("gives the same rates in force for the campus", async () => {
    expect(await gstRateService.optionsFor(1)).toEqual([
      { id: 1, rate: "0.00" },
      { id: 2, rate: "5.00" },
      { id: 6, rate: "28.00" },
    ]);
  });
});

describe("gstRateService.assertUsable", () => {
  it("accepts an active rate in force today, compared as a number (5, '5', '5.0' and '5.00'), reading inside the caller's transaction", async () => {
    for (const rate of [5, "5", "5.0", "5.00", "0", "28"]) await expect(gstRateService.assertUsable(TX, 1, rate)).resolves.toBeUndefined();
    expect(repo.listRates).toHaveBeenCalledWith(1, TX);
  });

  it("refuses with 400 a retired rate, a rate whose window has ended, one that has not started and one not in the master", async () => {
    await expect(gstRateService.assertUsable(TX, 1, "12.00")).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "GST 12% is not an active rate in the GST rates master. Choose another rate.",
    });
    await expect(gstRateService.assertUsable(TX, 1, "18")).rejects.toMatchObject({ status: 400, message: "GST 18% is not an active rate in the GST rates master. Choose another rate." });
    await expect(gstRateService.assertUsable(TX, 1, "40")).rejects.toMatchObject({ status: 400, message: "GST 40% is not an active rate in the GST rates master. Choose another rate." });
    await expect(gstRateService.assertUsable(TX, 1, "3")).rejects.toMatchObject({ status: 400, message: "GST 3% is not an active rate in the GST rates master. Choose another rate." });
  });

  it("refuses with 400 a value that is not a rate at all, without reading the master", async () => {
    await expect(gstRateService.assertUsable(TX, 1, "abc")).rejects.toMatchObject({ status: 400, message: "Choose a GST rate from the GST rates master." });
    await expect(gstRateService.assertUsable(TX, 1, "101")).rejects.toMatchObject({ status: 400 });
    expect(repo.listRates).not.toHaveBeenCalled();
  });

  it("reads with the pool when called outside a transaction", async () => {
    await gstRateService.assertUsable(null, 1, "5");
    expect(repo.listRates).toHaveBeenCalledWith(1);
  });
});

describe("gstRateService.create", () => {
  it("creates the rate with two decimals and writes one audit row in the same transaction", async () => {
    expect(await gstRateService.create(manager, { rate: "40", effectiveFrom: "2025-09-22", effectiveTo: "" })).toEqual({ id: 9 });
    expect(repo.findRate).toHaveBeenCalledWith(1, "40.00");
    expect(repo.insertRate).toHaveBeenCalledWith({ rate: "40.00", effectiveFrom: "2025-09-22", effectiveTo: null, campusId: 1, createdBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      {
        actorUserId: manager.id,
        campusId: 1,
        ipAddress: "10.0.0.2",
        entityType: "gst_rates",
        eventType: "CREATE",
        entityId: 9,
        summary: "GST rate 40% created",
        newValues: { rate: "40.00", effectiveFrom: "2025-09-22", effectiveTo: null },
      },
      TX,
    );
  });

  it("refuses a rate the campus already has with 409, and writes nothing", async () => {
    repo.findRate.mockResolvedValue(2);
    await expect(gstRateService.create(manager, { rate: "5", effectiveFrom: today })).rejects.toMatchObject({ status: 409, message: "This GST rate already exists. Edit it instead." });
    expect(repo.insertRate).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("turns a duplicate caught by the unique key (a race) into a 409", async () => {
    repo.insertRate.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(gstRateService.create(manager, { rate: "5", effectiveFrom: today })).rejects.toMatchObject({ status: 409 });
  });

  it("refuses a rate above 100, more than two decimals, a missing start date and an end before the start", async () => {
    await expect(gstRateService.create(manager, { rate: "101", effectiveFrom: today })).rejects.toThrow();
    await expect(gstRateService.create(manager, { rate: "5.125", effectiveFrom: today })).rejects.toThrow();
    await expect(gstRateService.create(manager, { rate: "5" })).rejects.toThrow();
    await expect(gstRateService.create(manager, { rate: "5", effectiveFrom: today, effectiveTo: addDays(today, -1) })).rejects.toThrow();
    expect(repo.insertRate).not.toHaveBeenCalled();
  });
});

describe("gstRateService.update", () => {
  it("changes only the window and the active flag (the rate is fixed), audited in the same transaction", async () => {
    await gstRateService.update(manager, 3, { rate: "7", effectiveFrom: "2017-07-01", effectiveTo: "2025-09-21", isActive: true });
    expect(repo.updateRate).toHaveBeenCalledWith(3, { effectiveFrom: "2017-07-01", effectiveTo: "2025-09-21", isActive: true, updatedBy: manager.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "UPDATE",
        entityType: "gst_rates",
        entityId: 3,
        summary: "GST rate 5% updated",
        oldValues: { rate: "5.00", effectiveFrom: "2017-07-01", effectiveTo: null, isActive: true },
        newValues: { effectiveFrom: "2017-07-01", effectiveTo: "2025-09-21", isActive: true },
      }),
      TX,
    );
  });

  it("a rate of another campus is not found (404)", async () => {
    repo.getRate.mockResolvedValue(row({ campusId: 2 }));
    await expect(gstRateService.update(manager, 3, { effectiveFrom: "2017-07-01", isActive: true })).rejects.toMatchObject({ status: 404, code: "GST_RATE_NOT_FOUND" });
    expect(repo.updateRate).not.toHaveBeenCalled();
  });
});

describe("gstRateService.deactivate", () => {
  it("switches the rate off (never deletes it) and audits it in the same transaction", async () => {
    await gstRateService.deactivate(manager, 3);
    expect(repo.updateRate).toHaveBeenCalledWith(3, expect.objectContaining({ isActive: false, effectiveFrom: "2017-07-01", effectiveTo: null, updatedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityId: 3, summary: "GST rate 5% deactivated", newValues: { isActive: false } }), TX);
    expect(Object.keys(repo)).not.toContain("deleteRate");
  });

  it("does nothing for a rate that is already off", async () => {
    repo.getRate.mockResolvedValue(row({ isActive: false }));
    await gstRateService.deactivate(manager, 3);
    expect(repo.updateRate).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("a missing rate is not found (404)", async () => {
    repo.getRate.mockResolvedValue(null);
    await expect(gstRateService.deactivate(manager, 99)).rejects.toMatchObject({ status: 404, code: "GST_RATE_NOT_FOUND" });
  });
});
