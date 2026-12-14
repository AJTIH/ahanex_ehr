import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({ getPatientById: vi.fn() }));
vi.mock("@/features/consultation/services/consultationService", () => ({ consultationService: { pendingProcedureRequests: vi.fn(async () => []), claimProcedureRequests: vi.fn() } }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ listProcedures: vi.fn(), getProceduresForBill: vi.fn() }));
vi.mock("@/features/billing/repositories/billRepository", () => ({
  insertBill: vi.fn(),
  insertLine: vi.fn(),
  listBillsOn: vi.fn(),
  lockBill: vi.fn(),
  getBill: vi.fn(),
  insertPayment: vi.fn(),
  insertRefund: vi.fn(),
  markCancelled: vi.fn(),
  getBillDetail: vi.fn(),
}));

const numbering = await import("@/features/numbering-series/services/numberingService");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const bills = await import("@/features/billing/repositories/billRepository");
const { auditService } = await import("@/services/auditService");
const { billService } = await import("@/features/billing/services/billService");

const ALL = ["BILL.ACCESS", "BILL.VIEW", "BILL.ADD", "BILL.DISCOUNT.ADD", "BILL.PAYMENT.ADD", "BILL.CANCEL.ADD", "BILL.REFUND.ADD"];
const manager = makeActor({ permissions: ALL });
const cashier = makeActor({ permissions: ["BILL.ACCESS", "BILL.ADD"] });

const ecg = { id: 5, campusId: 1, code: "ECG", name: "ECG", groupId: 1, groupName: "Procedures", categoryId: 2, categoryName: "Cardiology", rate: "250.00", minAmount: "200.00", maxAmount: "300.00", isActive: true };
const direct = (extra = {}) => ({ patientId: null, walkInName: "Ravi", walkInMobile: "9876543210", lines: [{ procedureId: 5, quantity: 2, rate: "250" }], ...extra });
const standing = (extra = {}) => ({ id: 70, campusId: 1, billNo: "IN0000007", patientId: null, totalAmount: "500.00", status: "ACTIVE", creditNoteNo: null, paidAmount: "0.00", refundedAmount: "0.00", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  procedures.getProceduresForBill.mockResolvedValue([ecg]);
  numbering.numberingService.issue.mockImplementation(async (_conn, { documentType }) => ({ number: 1, formatted: { INVOICE: "IN0000007", PAYMENT: "RC0000003", REFUND: "RF0000002" }[documentType] }));
  bills.insertBill.mockResolvedValue(70);
  bills.insertPayment.mockResolvedValue(31);
  bills.insertRefund.mockResolvedValue(41);
  bills.markCancelled.mockResolvedValue(true);
  bills.getBill.mockResolvedValue(standing());
});

describe("discounts", () => {
  it("works out a line discount in percent and a whole-bill discount in rupees, and stores every figure", async () => {
    const result = await billService.create(manager, direct({
      lines: [{ procedureId: 5, quantity: 2, rate: "250", discount: { type: "PERCENT", value: "10" }, discountReason: "Staff relative" }],
      discount: { type: "AMOUNT", value: "50" },
      discountReason: "Festival offer",
    }));
    // 2 x 250 = 500, less 10% = 450, less 50 = 400
    expect(result.totalAmount).toBe("400.00");
    expect(bills.insertLine).toHaveBeenCalledWith(expect.objectContaining({ amount: "500.00", discountAmount: "50.00", discountReason: "Staff relative", netAmount: "450.00" }), TX);
    expect(bills.insertBill).toHaveBeenCalledWith(expect.objectContaining({ grossAmount: "500.00", lineDiscountTotal: "50.00", billDiscountAmount: "50.00", billDiscountReason: "Festival offer", totalAmount: "400.00" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BILL_DISCOUNT_GIVEN", entityId: 70 }), TX);
  });

  it("needs the discount right, for a line and for the whole bill", async () => {
    const line = direct({ lines: [{ procedureId: 5, quantity: 1, rate: "250", discount: { type: "AMOUNT", value: "10" }, discountReason: "x" }] });
    await expect(billService.create(cashier, line)).rejects.toMatchObject({ status: 403 });
    await expect(billService.create(cashier, direct({ discount: { type: "AMOUNT", value: "10" }, discountReason: "x" }))).rejects.toMatchObject({ status: 403 });
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("refuses a discount without a reason, a discount above the amount and a percentage above 100", async () => {
    await expect(billService.create(manager, direct({ discount: { type: "AMOUNT", value: "10" } }))).rejects.toThrow();
    await expect(billService.create(manager, direct({ lines: [{ procedureId: 5, quantity: 1, rate: "250", discount: { type: "AMOUNT", value: "251" }, discountReason: "x" }] }))).rejects.toThrow(/more than the amount/);
    await expect(billService.create(manager, direct({ discount: { type: "AMOUNT", value: "501" }, discountReason: "x" }))).rejects.toThrow(/more than the bill/);
    await expect(billService.create(manager, direct({ discount: { type: "PERCENT", value: "101" }, discountReason: "x" }))).rejects.toThrow();
    expect(bills.insertBill).not.toHaveBeenCalled();
  });

  it("allows a 100% discount: a bill of no charge", async () => {
    const result = await billService.create(manager, direct({ discount: { type: "PERCENT", value: "100" }, discountReason: "Charity" }));
    expect(result.totalAmount).toBe("0.00");
  });
});

describe("payment when the bill is saved", () => {
  it("takes the payments, each with its own receipt number, in the same transaction, and returns the balance", async () => {
    const result = await billService.create(manager, direct({ payments: [{ mode: "CASH", amount: "200" }, { mode: "UPI", amount: "100", reference: "UPI123" }] }));
    expect(result).toMatchObject({ paidAmount: "300.00", balance: "200.00" });
    expect(bills.insertPayment).toHaveBeenCalledTimes(2);
    expect(bills.insertPayment).toHaveBeenCalledWith(expect.objectContaining({ billId: 70, receiptNo: "RC0000003", amount: "200.00", mode: "CASH", receivedBy: manager.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BILL_PAYMENT_TAKEN" }), TX);
  });

  it("needs the payment right, and refuses payments above the total and a UPI payment without a reference", async () => {
    await expect(billService.create(cashier, direct({ payments: [{ mode: "CASH", amount: "100" }] }))).rejects.toMatchObject({ status: 403 });
    await expect(billService.create(manager, direct({ payments: [{ mode: "CASH", amount: "500.01" }] }))).rejects.toThrow(/more than the bill total/);
    await expect(billService.create(manager, direct({ payments: [{ mode: "UPI", amount: "100" }] }))).rejects.toThrow();
    expect(bills.insertBill).not.toHaveBeenCalled();
  });
});

authorizationCases({ name: "billService.addPayments", right: "BILL.PAYMENT.ADD", call: (a) => billService.addPayments(a, 70, { payments: [{ mode: "CASH", amount: "100" }] }), untouched: () => expect(bills.insertPayment).not.toHaveBeenCalled() });
authorizationCases({ name: "billService.cancel", right: "BILL.CANCEL.ADD", call: (a) => billService.cancel(a, 70, { reason: "Entered twice" }), untouched: () => expect(bills.markCancelled).not.toHaveBeenCalled() });
authorizationCases({ name: "billService.refund", right: "BILL.REFUND.ADD", call: (a) => { bills.getBill.mockResolvedValue(standing({ status: "CANCELLED", creditNoteNo: "CN0000001", paidAmount: "200.00" })); return billService.refund(a, 70, { mode: "CASH", amount: "100" }); }, untouched: () => expect(bills.insertRefund).not.toHaveBeenCalled() });

describe("addPayments (the balance, later)", () => {
  it("takes a later payment up to the balance, locking the bill first", async () => {
    bills.getBill.mockResolvedValue(standing({ paidAmount: "200.00" }));
    const result = await billService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "300" }] });
    expect(bills.lockBill).toHaveBeenCalledWith(70, TX);
    expect(result.balance).toBe("0.00");
  });

  it("refuses more than the balance, a paid bill, a cancelled bill and a bill of another campus", async () => {
    bills.getBill.mockResolvedValue(standing({ paidAmount: "200.00" }));
    await expect(billService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "300.01" }] })).rejects.toThrow(/balance is only/);
    bills.getBill.mockResolvedValue(standing({ paidAmount: "500.00" }));
    await expect(billService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/already paid/);
    bills.getBill.mockResolvedValue(standing({ status: "CANCELLED" }));
    await expect(billService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toThrow(/stands/);
    bills.getBill.mockResolvedValue(standing({ campusId: 2 }));
    await expect(billService.addPayments(manager, 70, { payments: [{ mode: "CASH", amount: "1" }] })).rejects.toMatchObject({ code: "BILL_NOT_FOUND", status: 404 });
    expect(bills.insertPayment).not.toHaveBeenCalled();
  });
});

describe("cancel", () => {
  it("cancels with a credit note from the REFUND series and returns the money paid, all in one transaction", async () => {
    bills.getBill.mockResolvedValue(standing({ paidAmount: "300.00" }));
    const result = await billService.cancel(manager, 70, { reason: "Entered twice", refund: { mode: "UPI", reference: "UPI9" } });
    expect(numbering.numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "REFUND" });
    expect(bills.markCancelled).toHaveBeenCalledWith({ id: 70, userId: manager.id, reason: "Entered twice", creditNoteNo: "RF0000002" }, TX);
    expect(bills.insertRefund).toHaveBeenCalledWith(expect.objectContaining({ billId: 70, amount: "300.00", mode: "UPI", reference: "UPI9", refundedBy: manager.id }), TX);
    expect(result).toMatchObject({ creditNoteNo: "RF0000002", refundDue: "0.00" });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BILL_CANCELLED" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BILL_REFUND_GIVEN" }), TX);
  });

  it("leaves the money due when no refund is chosen", async () => {
    bills.getBill.mockResolvedValue(standing({ paidAmount: "300.00" }));
    const result = await billService.cancel(manager, 70, { reason: "Entered twice" });
    expect(bills.insertRefund).not.toHaveBeenCalled();
    expect(result.refundDue).toBe("300.00");
  });

  it("needs the refund right only when money is returned in the same step", async () => {
    const canCancelOnly = makeActor({ permissions: ["BILL.CANCEL.ADD"] });
    bills.getBill.mockResolvedValue(standing({ paidAmount: "300.00" }));
    await expect(billService.cancel(canCancelOnly, 70, { reason: "Entered twice", refund: { mode: "CASH" } })).rejects.toMatchObject({ status: 403 });
    expect(bills.markCancelled).not.toHaveBeenCalled();
    await expect(billService.cancel(canCancelOnly, 70, { reason: "Entered twice" })).resolves.toMatchObject({ refundDue: "300.00" });
  });

  it("needs a reason and a bill that stands; the bill is never deleted", async () => {
    await expect(billService.cancel(manager, 70, { reason: " " })).rejects.toThrow();
    bills.getBill.mockResolvedValue(standing({ status: "CANCELLED", creditNoteNo: "RF1" }));
    await expect(billService.cancel(manager, 70, { reason: "Entered twice" })).rejects.toThrow(/already cancelled/);
    bills.getBill.mockResolvedValue(standing());
    bills.markCancelled.mockResolvedValue(false);
    await expect(billService.cancel(manager, 70, { reason: "Entered twice" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("refund (later)", () => {
  const cancelled = (extra = {}) => standing({ status: "CANCELLED", creditNoteNo: "RF0000002", paidAmount: "300.00", ...extra });

  it("returns part of what is due and says what is still due", async () => {
    bills.getBill.mockResolvedValue(cancelled());
    expect(await billService.refund(manager, 70, { mode: "CASH", amount: "100" })).toMatchObject({ refundId: 41, refundDue: "200.00" });
    expect(bills.insertRefund).toHaveBeenCalledWith(expect.objectContaining({ amount: "100.00", mode: "CASH" }), TX);
  });

  it("refuses more than is due, a bill that stands and a bill with nothing left to return", async () => {
    bills.getBill.mockResolvedValue(cancelled({ refundedAmount: "250.00" }));
    await expect(billService.refund(manager, 70, { mode: "CASH", amount: "50.01" })).rejects.toThrow(/left to return/);
    bills.getBill.mockResolvedValue(cancelled({ refundedAmount: "300.00" }));
    await expect(billService.refund(manager, 70, { mode: "CASH", amount: "1" })).rejects.toThrow(/Nothing is left/);
    bills.getBill.mockResolvedValue(standing({ paidAmount: "300.00" }));
    await expect(billService.refund(manager, 70, { mode: "CASH", amount: "1" })).rejects.toThrow(/cancelled bill/);
    expect(bills.insertRefund).not.toHaveBeenCalled();
  });
});

describe("listToday", () => {
  it("adds the payment status, the balance and the refund still due to each bill", async () => {
    bills.listBillsOn.mockResolvedValue([
      { id: 1, status: "ACTIVE", totalAmount: "500.00", paidAmount: "200.00", refundedAmount: "0.00" },
      { id: 2, status: "CANCELLED", totalAmount: "500.00", paidAmount: "500.00", refundedAmount: "200.00" },
      { id: 3, status: "ACTIVE", totalAmount: "0.00", paidAmount: "0.00", refundedAmount: "0.00" },
    ]);
    const list = await billService.listToday(manager);
    expect(list.map((b) => [b.paymentStatus, b.balance, b.refundDue])).toEqual([
      ["PART", "300.00", "0.00"],
      ["CANCELLED", "0.00", "300.00"],
      ["NO_CHARGE", "0.00", "0.00"],
    ]);
  });
});

describe("get (the bill page and the printed copy)", () => {
  const detail = (extra = {}) => ({ id: 70, campusId: 1, billNo: "IN0000007", status: "ACTIVE", totalAmount: "500.00", payments: [{ amount: "200.00" }, { amount: "100.00" }], refunds: [], ...extra });

  it("adds what was paid, the balance and, for a cancelled bill, the refund still due", async () => {
    bills.getBillDetail.mockResolvedValue(detail());
    expect(await billService.get(manager, 70)).toMatchObject({ paidAmount: "300.00", balance: "200.00", refundDue: "0.00" });
    bills.getBillDetail.mockResolvedValue(detail({ status: "CANCELLED", refunds: [{ amount: "100.00" }] }));
    expect(await billService.get(manager, 70)).toMatchObject({ balance: "0.00", refundedAmount: "100.00", refundDue: "200.00" });
  });

  it("needs the view right and treats a bill of another campus as not found", async () => {
    bills.getBillDetail.mockResolvedValue(detail());
    await expect(billService.get(cashier, 70)).rejects.toMatchObject({ status: 403 });
    bills.getBillDetail.mockResolvedValue(detail({ campusId: 2 }));
    await expect(billService.get(manager, 70)).rejects.toMatchObject({ code: "BILL_NOT_FOUND", status: 404 });
    bills.getBillDetail.mockResolvedValue(null);
    await expect(billService.get(manager, 70)).rejects.toMatchObject({ status: 404 });
  });
});
