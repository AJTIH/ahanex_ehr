import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn() } }));
vi.mock("@/features/ip-bill/services/ipBillService", () => ({ ipBillService: { accountInTransaction: vi.fn(), receivePaymentIn: vi.fn(), accountSummary: vi.fn() } }));
vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(), setCreditCollected: vi.fn(), setReceiptDone: vi.fn(), listCollectable: vi.fn() }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");
const entries = await import("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository");
const { ipCreditCollectionService } = await import("@/features/ip-credit-collection/services/ipCreditCollectionService");

const clerk = makeActor({ id: 92, permissions: ["IP.CREDITCOLL.VIEW", "IP.CREDITCOLL.ADD"] });
const pay = { payment: { amount: "500", mode: "CASH" } };

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue({ id: 70, campusId: 1 });
  entries.getLive.mockResolvedValue({ id: 5, creditStatus: "PENDING", receiptStatus: "NOT_REQUIRED" });
  ipBillService.receivePaymentIn.mockResolvedValue({ id: 12, documentNo: "PAYMENT-1" });
  ipBillService.accountInTransaction.mockResolvedValue({ account: { balance: "0.00" } });
});

authorizationCases({ name: "ipCreditCollectionService.collect", right: "IP.CREDITCOLL.ADD", call: (a) => ipCreditCollectionService.collect(a, 70, pay), untouched: () => expect(ipBillService.receivePaymentIn).not.toHaveBeenCalled() });

describe("collect", () => {
  it("marks the credit collected when nothing is owed any more", async () => {
    ipBillService.accountInTransaction.mockResolvedValue({ account: { balance: "0.00" } });
    await expect(ipCreditCollectionService.collect(clerk, 70, pay)).resolves.toMatchObject({ documentNo: "PAYMENT-1", cleared: true });
    expect(entries.setCreditCollected).toHaveBeenCalledWith(5, expect.anything());
  });
  it("keeps it pending after a part payment", async () => {
    ipBillService.accountInTransaction.mockResolvedValue({ account: { balance: "200.00" } });
    await expect(ipCreditCollectionService.collect(clerk, 70, pay)).resolves.toMatchObject({ cleared: false });
    expect(entries.setCreditCollected).not.toHaveBeenCalled();
  });
  it("finishes the receipt step of a cash bill when nothing is owed any more", async () => {
    entries.getLive.mockResolvedValue({ id: 5, creditStatus: "NONE", receiptStatus: "PENDING" });
    ipBillService.accountInTransaction.mockResolvedValue({ account: { balance: "0.00" } });
    await expect(ipCreditCollectionService.collect(clerk, 70, pay)).resolves.toMatchObject({ cleared: true });
    expect(entries.setReceiptDone).toHaveBeenCalledWith(5, expect.anything());
    expect(entries.setCreditCollected).not.toHaveBeenCalled();
  });
  it("is refused when nothing is pending", async () => {
    entries.getLive.mockResolvedValue({ id: 5, creditStatus: "NONE", receiptStatus: "DONE" });
    await expect(ipCreditCollectionService.collect(clerk, 70, pay)).rejects.toThrow("nothing to collect");
    expect(ipBillService.receivePaymentIn).not.toHaveBeenCalled();
  });
});
