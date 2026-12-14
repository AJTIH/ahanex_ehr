import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/consultation-fee/rules/fee-rules", async (importOriginal) => ({ ...(await importOriginal()), todayInClinic: vi.fn(() => "2026-12-06") }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async () => ({ formatted: "AD000001" })) } }));
vi.mock("@/features/ip-bill/services/ipBillService", () => ({
  ipBillService: { withLockedAccount: vi.fn(), addAdvanceEntries: vi.fn(), cancelAdvanceEntries: vi.fn(), accountSummary: vi.fn() },
}));
vi.mock("@/features/ip-advance/repositories/ipAdvanceRepository", () => ({
  insertAdvance: vi.fn(),
  getAdvance: vi.fn(),
  lockAdvance: vi.fn(),
  cancelAdvance: vi.fn(),
  listForAdmission: vi.fn(),
  getAdvanceWithLines: vi.fn(),
  findStandingByNumber: vi.fn(),
  hasLiveDischarge: vi.fn(),
  getPatientOfAdmission: vi.fn(),
}));

const repo = await import("@/features/ip-advance/repositories/ipAdvanceRepository");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { auditService } = await import("@/services/auditService");
const { ipAdvanceService } = await import("@/features/ip-advance/services/ipAdvanceService");

const ALL = ["IP.ADVANCE.ACCESS", "IP.ADVANCE.VIEW", "IP.ADVANCE.ADD", "IP.ADVANCE.PRINT", "IP.ADVANCE.CANCEL.ADD"];
const cashier = makeActor({ id: 90, permissions: ALL });
const REQUEST = "3f1c9f0e-5b0a-4d5c-9a52-0e0c2f6a1b11";
const input = (extra = {}) => ({ cash: "5000", requestId: REQUEST, ...extra });
const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", ...extra });
const patient = { admissionId: 70, ipNo: "IP000001", uhid: "UH1", patientName: "A B" };

beforeEach(() => {
  vi.clearAllMocks();
  ipBillService.withLockedAccount.mockImplementation(async (_actor, _id, fn) => fn({ conn: TX, admission: admission(), categories: [], entries: [], account: {} }));
  ipBillService.addAdvanceEntries.mockResolvedValue([11]);
  ipBillService.cancelAdvanceEntries.mockResolvedValue(1);
  ipBillService.accountSummary.mockResolvedValue({ netPayable: "0.00", advance: "0.00", received: "0.00", balance: "0.00", refundable: "0.00" });
  repo.hasLiveDischarge.mockResolvedValue(false);
  repo.insertAdvance.mockResolvedValue(21);
  repo.getAdvance.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, advanceNo: "AD000001", status: "ACTIVE" });
  repo.lockAdvance.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, advanceNo: "AD000001", status: "ACTIVE" });
  repo.cancelAdvance.mockResolvedValue(true);
  repo.findStandingByNumber.mockResolvedValue(patient);
  repo.listForAdmission.mockResolvedValue([]);
  repo.getAdvanceWithLines.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, lines: [] });
  repo.getPatientOfAdmission.mockResolvedValue({ ipNo: "IP000001" });
});

authorizationCases({ name: "ipAdvanceService.byNumber", right: "IP.ADVANCE.VIEW", call: (a) => ipAdvanceService.byNumber(a, "IP000001"), untouched: () => expect(repo.findStandingByNumber).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdvanceService.take", right: "IP.ADVANCE.ADD", call: (a) => ipAdvanceService.take(a, 70, input()), untouched: () => expect(repo.insertAdvance).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdvanceService.cancel", right: "IP.ADVANCE.CANCEL.ADD", call: (a) => ipAdvanceService.cancel(a, 21, { reason: "Wrong patient" }), untouched: () => expect(repo.cancelAdvance).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdvanceService.receipt", right: "IP.ADVANCE.PRINT", call: (a) => ipAdvanceService.receipt(a, 21), untouched: () => expect(repo.getAdvanceWithLines).not.toHaveBeenCalled() });

describe("take", () => {
  it("writes the header and a ledger entry for each paying mode in the locked account, and audits (review focus 4)", async () => {
    const result = await ipAdvanceService.take(cashier, 70, input({ cash: "1000", card: { amount: "500", approvalNo: "A1", last4: "1234" } }));
    expect(result).toEqual({ id: 21, advanceNo: "AD000001", total: "1500.00" });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "IP_ADVANCE" });
    expect(repo.insertAdvance).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, advanceNo: "AD000001", advanceDate: "2026-12-06", total: "1500.00", requestId: REQUEST, createdBy: cashier.id }), TX);
    const call = ipBillService.addAdvanceEntries.mock.calls[0];
    expect(call[3]).toMatchObject({ advanceId: 21, advanceNo: "AD000001" });
    expect(call[3].lines.map((l) => [l.mode, l.amount])).toEqual([["CASH", "1000.00"], ["CARD", "500.00"]]);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ADVANCE_TAKEN", entityId: 21 }), TX);
  });

  it("keeps card details out of the audit and takes nothing that is not part of the form", async () => {
    await ipAdvanceService.take(cashier, 70, input({ card: { amount: "500", approvalNo: "A1", last4: "1234", cardNumber: "4111111111111111" } }));
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/4111111111111111|1234/);
    expect(JSON.stringify(ipBillService.addAdvanceEntries.mock.calls)).not.toContain("4111111111111111");
  });

  it("refuses an admission that does not stand, and one with a discharge entry (review focus 2)", async () => {
    ipBillService.withLockedAccount.mockImplementation(async (_a, _i, fn) => fn({ conn: TX, admission: admission({ status: "DISCHARGED" }), categories: [], entries: [] }));
    await expect(ipAdvanceService.take(cashier, 70, input())).rejects.toMatchObject({ status: 400 });
    ipBillService.withLockedAccount.mockImplementation(async (_a, _i, fn) => fn({ conn: TX, admission: admission(), categories: [], entries: [] }));
    repo.hasLiveDischarge.mockResolvedValue(true);
    await expect(ipAdvanceService.take(cashier, 70, input())).rejects.toMatchObject({ status: 409, code: "IP_ADVANCE_DISCHARGING" });
    expect(repo.insertAdvance).not.toHaveBeenCalled();
    expect(numberingService.issue).not.toHaveBeenCalled();
  });

  it("a second save with the same request id is refused as already saved (review focus 1)", async () => {
    repo.insertAdvance.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(ipAdvanceService.take(cashier, 70, input())).rejects.toMatchObject({ status: 409, code: "IP_ADVANCE_DUPLICATE" });
    expect(ipBillService.addAdvanceEntries).not.toHaveBeenCalled();
  });

  it("refuses a form with no amount before touching anything", async () => {
    await expect(ipAdvanceService.take(cashier, 70, input({ cash: "" }))).rejects.toThrow();
    expect(ipBillService.withLockedAccount).not.toHaveBeenCalled();
  });
});

describe("cancel", () => {
  it("cancels the entries and the header together, with the reason, and audits", async () => {
    await ipAdvanceService.cancel(cashier, 21, { reason: "Wrong patient" });
    expect(ipBillService.cancelAdvanceEntries).toHaveBeenCalledWith(cashier, TX, expect.objectContaining({ id: 70 }), expect.objectContaining({ advanceId: 21, reason: "Wrong patient" }));
    expect(repo.cancelAdvance).toHaveBeenCalledWith(21, { userId: cashier.id, reason: "Wrong patient" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ADVANCE_CANCELLED", entityId: 21 }), TX);
  });

  it("changes nothing when the ledger refuses because money was given back (review focus 3)", async () => {
    ipBillService.cancelAdvanceEntries.mockRejectedValue(Object.assign(new Error("in use"), { status: 409, code: "IP_ENTRY_IN_USE" }));
    await expect(ipAdvanceService.cancel(cashier, 21, { reason: "Wrong patient" })).rejects.toMatchObject({ code: "IP_ENTRY_IN_USE" });
    expect(repo.cancelAdvance).not.toHaveBeenCalled();
  });

  it("needs a reason, an advance of this campus that is not cancelled yet, and an admission that stands", async () => {
    await expect(ipAdvanceService.cancel(cashier, 21, { reason: " " })).rejects.toThrow();
    repo.getAdvance.mockResolvedValue({ id: 21, campusId: 2, admissionId: 70, status: "ACTIVE" });
    await expect(ipAdvanceService.cancel(cashier, 21, { reason: "Wrong patient" })).rejects.toMatchObject({ status: 404 });
    repo.getAdvance.mockResolvedValue({ id: 21, campusId: 1, admissionId: 70, status: "ACTIVE" });
    repo.lockAdvance.mockResolvedValue({ id: 21, status: "CANCELLED" });
    await expect(ipAdvanceService.cancel(cashier, 21, { reason: "Wrong patient" })).rejects.toMatchObject({ code: "IP_ADVANCE_CANCELLED" });
    repo.lockAdvance.mockResolvedValue({ id: 21, status: "ACTIVE", advanceNo: "AD000001" });
    ipBillService.withLockedAccount.mockImplementation(async (_a, _i, fn) => fn({ conn: TX, admission: admission({ status: "DISCHARGED" }), categories: [], entries: [] }));
    await expect(ipAdvanceService.cancel(cashier, 21, { reason: "Wrong patient" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("byNumber", () => {
  it("finds the patient, trims and upper-cases the number, and audits the open", async () => {
    const result = await ipAdvanceService.byNumber(cashier, "  ip000001 ");
    expect(repo.findStandingByNumber).toHaveBeenCalledWith(1, "IP000001");
    expect(result).toMatchObject({ found: true, patient, canTake: true, blockedBy: null });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ADVANCE_VIEWED", entityId: 70 }));
  });

  it("says not found for a blank or unknown number, and blocks taking once a discharge entry exists", async () => {
    expect(await ipAdvanceService.byNumber(cashier, "  ")).toEqual({ found: false });
    repo.findStandingByNumber.mockResolvedValue(null);
    expect(await ipAdvanceService.byNumber(cashier, "x9")).toEqual({ found: false, number: "X9" });
    repo.findStandingByNumber.mockResolvedValue(patient);
    repo.hasLiveDischarge.mockResolvedValue(true);
    expect(await ipAdvanceService.byNumber(cashier, "IP000001")).toMatchObject({ canTake: false, blockedBy: expect.stringMatching(/discharge entry/) });
  });

  it("does not offer Add to a user who only has View", async () => {
    const viewer = makeActor({ id: 91, permissions: ["IP.ADVANCE.ACCESS", "IP.ADVANCE.VIEW"] });
    expect((await ipAdvanceService.byNumber(viewer, "IP000001")).canTake).toBe(false);
  });
});

describe("receipt", () => {
  it("returns the advance with its patient, and does not find another campus's advance", async () => {
    expect((await ipAdvanceService.receipt(cashier, 21)).patient).toEqual({ ipNo: "IP000001" });
    repo.getAdvanceWithLines.mockResolvedValue({ id: 21, campusId: 2, admissionId: 70, lines: [] });
    await expect(ipAdvanceService.receipt(cashier, 21)).rejects.toMatchObject({ status: 404 });
    await expect(ipAdvanceService.receipt(cashier, "abc")).rejects.toMatchObject({ status: 404 });
  });
});
