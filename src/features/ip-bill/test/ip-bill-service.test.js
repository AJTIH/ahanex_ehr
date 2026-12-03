import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async (_c, { documentType }) => ({ formatted: `${documentType}-1` })) } }));
vi.mock("@/features/ip-bill/repositories/ipBillRepository", () => ({
  getAdmissionForBill: vi.fn(),
  lockAdmission: vi.fn(),
  listCategories: vi.fn(),
  listEntries: vi.fn(),
  insertEntry: vi.fn(),
  getEntryForUpdate: vi.fn(),
  getEntry: vi.fn(),
  cancelEntry: vi.fn(),
  insertBill: vi.fn(),
  insertBillLine: vi.fn(),
  listBills: vi.fn(),
  getBill: vi.fn(),
  listAuths: vi.fn(),
  insertAuth: vi.fn(),
  getAuthForUpdate: vi.fn(),
  updateAuth: vi.fn(),
  listStandingAccounts: vi.fn(),
}));

const repo = await import("@/features/ip-bill/repositories/ipBillRepository");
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

authorizationCases({ name: "ipBillService.receive", right: "IP.BILL.ADD", call: (a) => ipBillService.receive(a, 70, { type: "ADVANCE", amount: "100", mode: "CASH" }), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBillService.refund", right: "IP.BILL.REFUND.ADD", call: (a) => { repo.listEntries.mockResolvedValue([entry(2, "DEPOSIT", "300.00")]); return ipBillService.refund(a, 70, { source: "DEPOSIT", amount: "10", mode: "CASH", reason: "Left" }); }, untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBillService.discount", right: "IP.BILL.DISCOUNT.ADD", call: (a) => ipBillService.discount(a, 70, { amount: "10", reason: "Staff" }), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBillService.cancelEntry", right: "IP.BILL.CANCEL.ADD", call: (a) => { repo.getEntryForUpdate.mockResolvedValue({ id: 1, admissionId: 70, entryType: "ADVANCE", amount: "50.00", status: "ACTIVE" }); repo.cancelEntry.mockResolvedValue(true); return ipBillService.cancelEntry(a, 70, 1, { reason: "Wrong" }); }, untouched: () => expect(repo.cancelEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipBillService.generateInterim", right: "IP.BILL.ADD", call: (a) => ipBillService.generateInterim(a, 70), untouched: () => expect(repo.insertBill).not.toHaveBeenCalled() });

describe("campus", () => {
  it("an admission of another campus is not found", async () => {
    repo.getAdmissionForBill.mockResolvedValue({ id: 70, campusId: 2, ipNo: "X", status: "ADMITTED" });
    await expect(ipBillService.receive(cashier, 70, { type: "ADVANCE", amount: "100", mode: "CASH" })).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND" });
  });
});

describe("receive", () => {
  it("locks the admission, numbers the receipt, saves and audits in one transaction", async () => {
    const r = await ipBillService.receive(cashier, 70, { type: "ADVANCE", amount: "500", mode: "CASH" });
    expect(r).toEqual({ id: 11, documentNo: "PAYMENT-1" });
    expect(repo.lockAdmission).toHaveBeenCalledWith(70, TX);
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "ADVANCE", amount: "500.00", documentNo: "PAYMENT-1", createdBy: cashier.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_MONEY_RECEIVED" }), TX);
  });
  it("a payment cannot be more than the outstanding", async () => {
    await expect(ipBillService.receive(cashier, 70, { type: "PAYMENT", amount: "1000.01", mode: "CASH" })).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });
});

describe("refund", () => {
  it("cannot give back more than the credit, nor more than the deposit held", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "ADVANCE", "1200.00"), entry(2, "DEPOSIT", "300.00")]);
    await expect(ipBillService.refund(cashier, 70, { source: "ADVANCE", amount: "200.01", mode: "CASH", reason: "Excess" })).rejects.toMatchObject({ code: "IP_REFUND_TOO_MUCH" });
    await expect(ipBillService.refund(cashier, 70, { source: "DEPOSIT", amount: "300.01", mode: "CASH", reason: "Leaving" })).rejects.toMatchObject({ code: "IP_REFUND_TOO_MUCH" });
    await ipBillService.refund(cashier, 70, { source: "DEPOSIT", amount: "300", mode: "CASH", reason: "Leaving" });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "REFUND_DEPOSIT", documentNo: "REFUND-1" }), TX);
  });
});

describe("adjustDeposit and discount", () => {
  it("adjusts only what is held and owed", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "DEPOSIT", "400.00")]);
    await expect(ipBillService.adjustDeposit(cashier, 70, { amount: "400.01" })).rejects.toMatchObject({ code: "IP_DEPOSIT_SHORT" });
    await ipBillService.adjustDeposit(cashier, 70, { amount: "400" });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "DEPOSIT_ADJUST", amount: "400.00" }), TX);
  });
  it("a discount cannot pass what is still owed", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "ADVANCE", "900.00")]);
    await expect(ipBillService.discount(cashier, 70, { amount: "100.01", reason: "Staff" })).rejects.toMatchObject({ code: "IP_DISCOUNT_TOO_MUCH" });
    await ipBillService.discount(cashier, 70, { amount: "100", reason: "Staff" });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryType: "DISCOUNT", reason: "Staff" }), TX);
  });
});

describe("cancelEntry", () => {
  it("cancels with the reason; refuses a deposit already adjusted, and one of another admission", async () => {
    repo.listEntries.mockResolvedValue([entry(1, "DEPOSIT", "400.00"), entry(2, "DEPOSIT_ADJUST", "400.00"), entry(3, "ADVANCE", "50.00")]);
    repo.getEntryForUpdate.mockResolvedValue({ id: 3, admissionId: 70, entryType: "ADVANCE", amount: "50.00", status: "ACTIVE" });
    repo.cancelEntry.mockResolvedValue(true);
    await ipBillService.cancelEntry(cashier, 70, 3, { reason: "Wrong amount" });
    expect(repo.cancelEntry).toHaveBeenCalledWith(3, { userId: cashier.id, reason: "Wrong amount" }, TX);
    repo.getEntryForUpdate.mockResolvedValue({ id: 1, admissionId: 70, entryType: "DEPOSIT", amount: "400.00", status: "ACTIVE" });
    await expect(ipBillService.cancelEntry(cashier, 70, 1, { reason: "Wrong" })).rejects.toMatchObject({ code: "IP_ENTRY_IN_USE" });
    repo.getEntryForUpdate.mockResolvedValue({ id: 9, admissionId: 71, entryType: "ADVANCE", amount: "5.00", status: "ACTIVE" });
    await expect(ipBillService.cancelEntry(cashier, 70, 9, { reason: "Wrong" })).rejects.toMatchObject({ code: "IP_ENTRY_NOT_FOUND" });
  });
});

describe("interim bill", () => {
  it("saves the statement with a line for each category", async () => {
    repo.insertBill.mockResolvedValue(5);
    const r = await ipBillService.generateInterim(cashier, 70);
    expect(r).toEqual({ id: 5, billNo: "IP_BILL-1" });
    expect(repo.insertBillLine).toHaveBeenCalledTimes(1);
    expect(repo.insertBill).toHaveBeenCalledWith(expect.objectContaining({ netPayable: "1000.00", balance: "1000.00" }), TX);
  });
  it("refuses when nothing is charged", async () => {
    repo.listCategories.mockResolvedValue([]);
    await expect(ipBillService.generateInterim(cashier, 70)).rejects.toMatchObject({ code: "IP_NOTHING_TO_BILL" });
  });
});
