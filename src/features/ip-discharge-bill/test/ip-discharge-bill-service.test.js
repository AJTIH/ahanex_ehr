import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn() } }));
vi.mock("@/features/ip-bill/repositories/ipBillRepository", () => ({ listBills: vi.fn() }));
vi.mock("@/features/ip-bill/services/ipBillService", () => ({ ipBillService: { accountInTransaction: vi.fn(), discountIn: vi.fn(), adjustDepositIn: vi.fn(), receivePaymentIn: vi.fn(), finalBillInTransaction: vi.fn() } }));
vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(), setBilled: vi.fn(), setReceiptDone: vi.fn() }));
vi.mock("@/features/ip-discharge-bill/repositories/ipDischargeBillRepository", () => ({ findByNumber: vi.fn(), findBillByRequest: vi.fn() }));
vi.mock("@/features/ip-credit-customer/repositories/creditCustomerRepository", () => ({ getCreditCustomer: vi.fn(), listCreditCustomers: vi.fn(async () => []) }));
vi.mock("@/features/ip-part-bill/repositories/ipPartBillRepository", () => ({ listSources: vi.fn(async () => []) }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");
const entries = await import("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository");
const customers = await import("@/features/ip-credit-customer/repositories/creditCustomerRepository");
const repo = await import("@/features/ip-discharge-bill/repositories/ipDischargeBillRepository");
const { ipDischargeBillService } = await import("@/features/ip-discharge-bill/services/ipDischargeBillService");

const cashier = makeActor({ id: 97, permissions: ["IP.DISCHARGEBILL.VIEW", "IP.DISCHARGE.BILLING.ADD", "IP.BILL.ADD", "IP.BILL.DISCOUNT.ADD"] });
const input = { requestId: "11111111-1111-4111-8111-111111111111", expectedNet: "1000.00", payType: "CASH", creditCustomerId: null };
const full = { ...input, discount: { amount: "50", reason: "Staff" }, useDeposit: "100", payment: { amount: "850", mode: "CASH" } };
const order = (fn) => fn.mock.invocationCallOrder[0];
const untouched = () => {
  expect(ipBillService.discountIn).not.toHaveBeenCalled();
  expect(ipBillService.adjustDepositIn).not.toHaveBeenCalled();
  expect(ipBillService.receivePaymentIn).not.toHaveBeenCalled();
  expect(ipBillService.finalBillInTransaction).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue({ id: 70, campusId: 1, status: "DISCHARGED", insuranceType: "CASH" });
  entries.getLive.mockResolvedValue({ id: 3, type: "NORMAL", billingStatus: "PENDING", receiptStatus: "PENDING", summaryStatus: "PENDING", creditStatus: "NONE" });
  entries.setBilled.mockResolvedValue(true);
  repo.findBillByRequest.mockResolvedValue(null);
  ipBillService.accountInTransaction.mockResolvedValue({ admission: { id: 70 }, account: { charges: "1000.00", paise: {} } });
  ipBillService.receivePaymentIn.mockResolvedValue({ id: 12 });
  ipBillService.finalBillInTransaction.mockResolvedValue({ id: 4, billNo: "FB000004", account: { balance: "0.00" } });
});

authorizationCases({ name: "ipDischargeBillService.save", right: "IP.DISCHARGE.BILLING.ADD", call: (a) => ipDischargeBillService.save(a, 70, input), untouched });

describe("save", () => {
  it("finishes the rent, then discount, deposit, payment and the final bill, in that order", async () => {
    await expect(ipDischargeBillService.save(cashier, 70, full)).resolves.toEqual({ billId: 4, billNo: "FB000004", receiptEntryId: 12, balance: "0.00" });
    const calls = [ipBillService.discountIn, ipBillService.adjustDepositIn, ipBillService.receivePaymentIn, ipBillService.finalBillInTransaction].map(order);
    expect(calls).toEqual([...calls].sort((a, b) => a - b));
    expect(ipBillService.finalBillInTransaction).toHaveBeenCalledWith(cashier, expect.anything(), 70, { requestId: input.requestId });
  });

  it.each([
    ["a payment without IP.BILL.ADD", "IP.BILL.ADD", { payment: { amount: "10", mode: "CASH" } }],
    ["the deposit without IP.BILL.ADD", "IP.BILL.ADD", { useDeposit: "10" }],
    ["a discount without its right", "IP.BILL.DISCOUNT.ADD", { discount: { amount: "10", reason: "Staff" } }],
  ])("refuses %s and writes nothing", async (_name, missing, extra) => {
    const actor = makeActor({ id: 97, permissions: ["IP.DISCHARGE.BILLING.ADD", "IP.BILL.ADD", "IP.BILL.DISCOUNT.ADD"].filter((p) => p !== missing) });
    await expect(ipDischargeBillService.save(actor, 70, { ...input, ...extra })).rejects.toMatchObject({ status: 403 });
    untouched();
  });

  it("needs a discharge entry whose bill is not made yet", async () => {
    entries.getLive.mockResolvedValue(null);
    await expect(ipDischargeBillService.save(cashier, 70, input)).rejects.toThrow("Make the discharge entry first.");
    entries.getLive.mockResolvedValue({ id: 3, billingStatus: "DONE" });
    await expect(ipDischargeBillService.save(cashier, 70, input)).rejects.toThrow("already made");
    untouched();
  });

  it("refuses when the charges changed", async () => {
    await expect(ipDischargeBillService.save(cashier, 70, { ...full, expectedNet: "900" })).rejects.toMatchObject({ code: "IP_CHARGES_CHANGED", status: 409 });
    untouched();
  });

  it("marks billing done: a cash bill with a balance has the receipt left; a credit bill goes to the chosen customer", async () => {
    ipBillService.finalBillInTransaction.mockResolvedValue({ id: 4, billNo: "FB000004", account: { balance: "300.00" } });
    await ipDischargeBillService.save(cashier, 70, input);
    expect(entries.setBilled).toHaveBeenLastCalledWith(3, { userId: cashier.id, credit: false, balance: "300.00", creditCustomerId: null }, expect.anything());
    customers.getCreditCustomer.mockResolvedValue({ id: 9, campusId: 1, isActive: true });
    await ipDischargeBillService.save(cashier, 70, { ...input, requestId: "22222222-2222-4222-8222-222222222222", payType: "CREDIT", creditCustomerId: 9 });
    expect(entries.setBilled).toHaveBeenLastCalledWith(3, { userId: cashier.id, credit: true, balance: "300.00", creditCustomerId: 9 }, expect.anything());
  });

  it("credit needs an active credit customer of this campus", async () => {
    await expect(ipDischargeBillService.save(cashier, 70, { ...input, payType: "CREDIT" })).rejects.toThrow();
    customers.getCreditCustomer.mockResolvedValue({ id: 9, campusId: 2, isActive: true });
    await expect(ipDischargeBillService.save(cashier, 70, { ...input, payType: "CREDIT", creditCustomerId: 9 })).rejects.toThrow("active credit customer");
    customers.getCreditCustomer.mockResolvedValue({ id: 9, campusId: 1, isActive: false });
    await expect(ipDischargeBillService.save(cashier, 70, { ...input, payType: "CREDIT", creditCustomerId: 9 })).rejects.toThrow("active credit customer");
    untouched();
  });

  it("a second save with the same request is refused", async () => {
    repo.findBillByRequest.mockResolvedValue(4);
    await expect(ipDischargeBillService.save(cashier, 70, full)).rejects.toMatchObject({ code: "IP_BILL_ALREADY_SAVED" });
    untouched();
  });

  it("a refused payment makes no bill", async () => {
    ipBillService.receivePaymentIn.mockRejectedValue(Object.assign(new Error("too much"), { code: "IP_PAYMENT_TOO_MUCH" }));
    await expect(ipDischargeBillService.save(cashier, 70, full)).rejects.toMatchObject({ code: "IP_PAYMENT_TOO_MUCH" });
    expect(ipBillService.finalBillInTransaction).not.toHaveBeenCalled();
  });
});

describe("byNumber", () => {
  it("shows no figures until the discharge entry exists", async () => {
    repo.findByNumber.mockResolvedValue({ admissionId: 70, status: "ADMITTED", ipNo: "IP000001" });
    entries.getLive.mockResolvedValue(null);
    const r = await ipDischargeBillService.byNumber(cashier, " ip000001 ");
    expect(r).toMatchObject({ found: true, state: "NO_ENTRY" });
    expect(r.categories).toBeUndefined();
    expect(repo.findByNumber).toHaveBeenCalledWith(1, "IP000001");
  });
});
