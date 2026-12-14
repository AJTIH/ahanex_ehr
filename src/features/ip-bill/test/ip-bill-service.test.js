import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async (_c, { documentType }) => ({ formatted: `${documentType}-1` })) } }));
vi.mock("@/features/ip-part-bill/repositories/ipPartBillRepository", () => ({ listSources: vi.fn() }));
vi.mock("@/features/ip-bill/repositories/ipBillRepository", () => ({
  getAdmissionForBill: vi.fn(),
  lockAdmission: vi.fn(),
  listCategories: vi.fn(),
  listEntries: vi.fn(),
  insertEntry: vi.fn(),
  getEntryForUpdate: vi.fn(),
  getEntry: vi.fn(),
  cancelEntry: vi.fn(),
  listAdvanceEntriesForUpdate: vi.fn(),
  insertBill: vi.fn(),
  insertBillLine: vi.fn(),
  listBills: vi.fn(),
  getBill: vi.fn(),
  returnedAmount: vi.fn(),
}));

const repo = await import("@/features/ip-bill/repositories/ipBillRepository");
const partRepo = await import("@/features/ip-part-bill/repositories/ipPartBillRepository");
const { auditService } = await import("@/services/auditService");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");

const ALL = ["IP.BILL.ACCESS", "IP.BILL.VIEW", "IP.BILL.ADD", "IP.BILL.PRINT", "IP.BILL.DISCOUNT.ADD", "IP.BILL.REFUND.ADD", "IP.BILL.CANCEL.ADD"];
const cashier = makeActor({ id: 96, permissions: ALL });
const cats = [{ category: "Room rent", source: "ROOM_RENT", gross: "1000.00", discount: "0.00", net: "1000.00" }];
const entry = (id, entryType, amount, status = "ACTIVE") => ({ id, entryType, amount, status });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForBill.mockResolvedValue({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED" });
  repo.listCategories.mockResolvedValue(cats);
  repo.listEntries.mockResolvedValue([]);
  repo.insertEntry.mockResolvedValue(11);
});


describe("campus", () => {
  it("an admission of another campus is not found", async () => {
    repo.getAdmissionForBill.mockResolvedValue({ id: 70, campusId: 2, ipNo: "X", status: "ADMITTED" });
    await expect(ipBillService.summary(cashier, 70)).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND" });
  });
});

describe("final bill", () => {
  const source = (category, gross, discount, net, src = "SERVICE") => ({ source: src, category, gross, discount, net, lines: [] });
  beforeEach(() => {
    repo.insertBill.mockResolvedValue(6);
    repo.listCategories.mockResolvedValue([
      { category: "Room rent", source: "ROOM_RENT", gross: "1000.00", discount: "0.00", net: "1000.00" },
      { category: "Procedures", source: "SERVICE", gross: "500.00", discount: "50.00", net: "450.00" },
    ]);
    partRepo.listSources.mockResolvedValue([source("Bed charges", "1000.00", "0.00", "1000.00", "ROOM_RENT"), source("Dressing", "300.00", "50.00", "250.00"), source("dressing", "200.00", "0.00", "200.00", "INVESTIGATION")]);
  });

  it("writes one line for each procedure category with gross, discount and net, and keeps the request id", async () => {
    const r = await ipBillService.finalBillInTransaction(cashier, TX, 70, { requestId: "11111111-1111-4111-8111-111111111111" });
    expect(r).toMatchObject({ id: 6, billNo: "IP_FINAL_BILL-1" });
    expect(repo.insertBill).toHaveBeenCalledWith(expect.objectContaining({ billType: "FINAL", requestId: "11111111-1111-4111-8111-111111111111", gross: "1500.00", netPayable: "1450.00" }), TX);
    expect(repo.insertBillLine.mock.calls.map(([line]) => line)).toEqual([
      { billId: 6, lineNo: 1, category: "Bed charges", description: "Bed charges", amount: "1000.00", grossAmount: "1000.00", discountAmount: "0.00" },
      { billId: 6, lineNo: 2, category: "Dressing", description: "Dressing", amount: "450.00", grossAmount: "500.00", discountAmount: "50.00" },
    ]);
  });

  it("refuses, saving nothing, when the categories do not add up to the account", async () => {
    partRepo.listSources.mockResolvedValue([source("Bed charges", "1000.00", "0.00", "1000.00", "ROOM_RENT")]);
    await expect(ipBillService.finalBillInTransaction(cashier, TX, 70)).rejects.toMatchObject({ code: "IP_BILL_MISMATCH", status: 409 });
    expect(repo.insertBill).not.toHaveBeenCalled();
  });
});

describe("money rules (for the discharge billing)", () => {
  const inState = (fn) => ipBillService.withLockedAccount(cashier, 70, fn);
  it("a payment cannot be more than the outstanding, and is numbered and audited when it fits", async () => {
    await expect(inState((s) => ipBillService.receivePaymentIn(cashier, s, { amount: "1000.01", mode: "CASH", reference: null }))).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    expect(repo.insertEntry).not.toHaveBeenCalled();
    const r = await inState((s) => ipBillService.receivePaymentIn(cashier, s, { amount: "500.00", mode: "CASH", reference: null }));
    expect(r).toEqual({ id: 11, documentNo: "PAYMENT-1" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_MONEY_RECEIVED" }), TX);
  });
  it("adjusts only what is held and owed", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "DEPOSIT", "400.00")]);
    await expect(inState((s) => ipBillService.adjustDepositIn(cashier, s, { amount: "400.01" }))).rejects.toMatchObject({ code: "IP_DEPOSIT_SHORT" });
    await inState((s) => ipBillService.adjustDepositIn(cashier, s, { amount: "400.00" }));
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "DEPOSIT_ADJUST", amount: "400.00" }), TX);
  });
  it("a discount cannot pass what is still owed", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "ADVANCE", "900.00")]);
    await expect(inState((s) => ipBillService.discountIn(cashier, s, { amount: "100.01", reason: "Staff" }))).rejects.toMatchObject({ code: "IP_DISCOUNT_TOO_MUCH" });
    await inState((s) => ipBillService.discountIn(cashier, s, { amount: "100.00", reason: "Staff" }));
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "DISCOUNT", reason: "Staff" }), TX);
  });
});

describe("advance entries (for the IP advance feature)", () => {
  const admission = { id: 70, ipNo: "IP000001" };
  const line = (mode, amount, extra = {}) => ({ mode, amount, reference: null, bank: null, instrumentType: null, instrumentDate: null, cardLast4: null, machine: null, ...extra });

  it("hands the locked account to the callback", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "ADVANCE", "100.00")]);
    const state = await ipBillService.withLockedAccount(cashier, 70, async (s) => s);
    expect(repo.lockAdmission).toHaveBeenCalledWith(70, TX);
    expect(state.admission).toMatchObject({ id: 70 });
    expect(state.entries).toHaveLength(1);
  });

  it("writes one ADVANCE entry for each line under the advance number, with the instrument details, and audits each", async () => {
    repo.insertEntry.mockResolvedValueOnce(31).mockResolvedValueOnce(32);
    const ids = await ipBillService.addAdvanceEntries(cashier, TX, admission, { advanceId: 21, advanceNo: "AD000001", lines: [line("CASH", "1000.00"), line("CHQ", "2000.00", { reference: "123456", bank: "SBI", instrumentType: "CHEQUE", instrumentDate: "2026-12-06" })] });
    expect(ids).toEqual([31, 32]);
    expect(repo.insertEntry).toHaveBeenNthCalledWith(1, expect.objectContaining({ admissionId: 70, advanceId: 21, entryType: "ADVANCE", amount: "1000.00", mode: "CASH", documentNo: "AD000001", createdBy: cashier.id }), TX);
    expect(repo.insertEntry).toHaveBeenNthCalledWith(2, expect.objectContaining({ mode: "CHQ", reference: "123456", bank: "SBI", instrumentType: "CHEQUE", instrumentDate: "2026-12-06" }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(2);
  });

  it("cancels every entry of the advance with the reason, and audits each", async () => {
    repo.listAdvanceEntriesForUpdate.mockResolvedValue([{ id: 31, amount: "1000.00" }, { id: 32, amount: "2000.00" }]);
    repo.cancelEntry.mockResolvedValue(true);
    const entries = [entry(31, "ADVANCE", "1000.00"), entry(32, "ADVANCE", "2000.00")];
    expect(await ipBillService.cancelAdvanceEntries(cashier, TX, admission, { advanceId: 21, reason: "Wrong patient", categories: cats, entries })).toBe(2);
    expect(repo.cancelEntry).toHaveBeenCalledWith(31, { userId: cashier.id, reason: "Wrong patient" }, TX);
    expect(repo.cancelEntry).toHaveBeenCalledWith(32, { userId: cashier.id, reason: "Wrong patient" }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(2);
  });

  it("refuses to cancel an advance whose money was already given back, and cancels nothing", async () => {
    repo.listAdvanceEntriesForUpdate.mockResolvedValue([{ id: 31, amount: "1000.00" }]);
    const entries = [entry(31, "ADVANCE", "1000.00"), entry(40, "REFUND_ADVANCE", "1000.00")];
    await expect(ipBillService.cancelAdvanceEntries(cashier, TX, admission, { advanceId: 21, reason: "Wrong patient", categories: cats, entries })).rejects.toMatchObject({ code: "IP_ENTRY_IN_USE" });
    expect(repo.cancelEntry).not.toHaveBeenCalled();
  });
});

authorizationCases({ name: "ipBillService.summary", right: "IP.BILL.VIEW", call: (a) => ipBillService.summary(a, 70), untouched: () => expect(repo.listCategories).not.toHaveBeenCalled() });

describe("summary", () => {
  it("adds the returns back into gross so that gross - return - discount + tax is the net", async () => {
    repo.returnedAmount.mockResolvedValue("200.00");
    repo.listEntries.mockResolvedValue([entry(1, "DISCOUNT", "50.00"), entry(2, "ADVANCE", "400.00"), entry(3, "REFUND_ADVANCE", "100.00"), entry(4, "PAYMENT", "150.00")]);
    await expect(ipBillService.summary(cashier, 70)).resolves.toEqual({ gross: "1200.00", tax: "0.00", returned: "200.00", discount: "50.00", net: "950.00", advance: "300.00", payable: "500.00" });
  });
});
