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
vi.mock("@/features/ip-discharge/repositories/ipDischargeRepository", () => ({ getLive: vi.fn() }));
vi.mock("@/features/ip-discharge-bill/repositories/ipDischargeBillRepository", () => ({ findByNumber: vi.fn(), findBillByRequest: vi.fn() }));
vi.mock("@/features/ip-part-bill/repositories/ipPartBillRepository", () => ({ listSources: vi.fn(async () => []) }));
vi.mock("@/features/ip-room-rent/services/roomRentService", () => ({ roomRentService: { finalizeInTransaction: vi.fn() } }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");
const discharges = await import("@/features/ip-discharge/repositories/ipDischargeRepository");
const repo = await import("@/features/ip-discharge-bill/repositories/ipDischargeBillRepository");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");
const { ipDischargeBillService } = await import("@/features/ip-discharge-bill/services/ipDischargeBillService");

const cashier = makeActor({ id: 97, permissions: ["IP.DISCHARGEBILL.VIEW", "IP.DISCHARGE.BILLING.ADD", "IP.BILL.ADD", "IP.BILL.DISCOUNT.ADD"] });
const input = { requestId: "11111111-1111-4111-8111-111111111111", expectedNet: "1000.00" };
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
  ipAdmissionService.admissionForDischarge.mockResolvedValue({ id: 70, campusId: 1, status: "ADMITTED" });
  discharges.getLive.mockResolvedValue({ id: 3, status: "INITIATED", type: "NORMAL" });
  repo.findBillByRequest.mockResolvedValue(null);
  ipBillService.accountInTransaction.mockResolvedValue({ admission: { id: 70 }, account: { charges: "1000.00", paise: {} } });
  ipBillService.receivePaymentIn.mockResolvedValue({ id: 12 });
  ipBillService.finalBillInTransaction.mockResolvedValue({ id: 4, billNo: "FB000004", account: { balance: "0.00" } });
});

authorizationCases({ name: "ipDischargeBillService.save", right: "IP.DISCHARGE.BILLING.ADD", call: (a) => ipDischargeBillService.save(a, 70, input), untouched });

describe("save", () => {
  it("finishes the rent, then discount, deposit, payment and the final bill, in that order", async () => {
    await expect(ipDischargeBillService.save(cashier, 70, full)).resolves.toEqual({ billId: 4, billNo: "FB000004", receiptEntryId: 12, balance: "0.00" });
    const calls = [roomRentService.finalizeInTransaction, ipBillService.discountIn, ipBillService.adjustDepositIn, ipBillService.receivePaymentIn, ipBillService.finalBillInTransaction].map(order);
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

  it("needs a discharge entry that is not completed", async () => {
    discharges.getLive.mockResolvedValue(null);
    await expect(ipDischargeBillService.save(cashier, 70, input)).rejects.toThrow("Make the discharge entry first.");
    discharges.getLive.mockResolvedValue({ id: 3, status: "COMPLETED" });
    await expect(ipDischargeBillService.save(cashier, 70, input)).rejects.toThrow("already been discharged");
    untouched();
  });

  it("refuses when the charges changed, then records the rent that is due on its own", async () => {
    await expect(ipDischargeBillService.save(cashier, 70, { ...full, expectedNet: "900" })).rejects.toMatchObject({ code: "IP_CHARGES_CHANGED", status: 409 });
    expect(roomRentService.finalizeInTransaction).toHaveBeenCalledTimes(2);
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
    discharges.getLive.mockResolvedValue(null);
    const r = await ipDischargeBillService.byNumber(cashier, " ip000001 ");
    expect(r).toMatchObject({ found: true, state: "NO_ENTRY" });
    expect(r.categories).toBeUndefined();
    expect(repo.findByNumber).toHaveBeenCalledWith(1, "IP000001");
  });
});
