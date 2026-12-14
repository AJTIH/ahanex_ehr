import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { orderSchema, resultSchema } from "../validations/investigation-validation.js";

vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(async () => null) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({ findStandingByNumber: vi.fn(), getAdmissionCard: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ getProceduresForBill: vi.fn(), listProcedures: vi.fn() }));
vi.mock("@/features/ip-investigation/repositories/ipInvestigationRepository", () => ({
  getAdmissionForInvestigation: vi.fn(),
  insertOrder: vi.fn(),
  listForAdmission: vi.fn(),
  listOpen: vi.fn(),
  getForUpdate: vi.fn(),
  markCollected: vi.fn(),
  saveResult: vi.fn(),
  markApproved: vi.fn(),
  markReviewed: vi.fn(),
  markCancelled: vi.fn(),
  listStandingWithCounts: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const repo = await import("@/features/ip-investigation/repositories/ipInvestigationRepository");
const { auditService } = await import("@/services/auditService");
const { ipInvestigationService } = await import("@/features/ip-investigation/services/ipInvestigationService");

const ALL = ["IP.INVEST.ACCESS", "IP.INVEST.VIEW", "IP.INVEST.ORDER.ADD", "IP.INVEST.COLLECT.ADD", "IP.INVEST.RESULT.ADD", "IP.INVEST.APPROVE.ADD", "IP.INVEST.REVIEW.ADD", "IP.INVEST.CANCEL.ADD"];
const user = makeActor({ id: 97, permissions: ALL });
const test = (extra = {}) => ({ id: 4, code: "CBC", name: "Complete blood count", groupName: "Laboratory", rate: "350.00", isActive: true, groupIsInvestigation: true, ...extra });
const order = (extra = {}) => ({ id: 30, campusId: 1, admissionId: 70, ipNo: "IP000001", procedureId: 4, procedureCode: "CBC", status: "ORDERED", resultFlag: null, reviewedAt: null, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getAdmissionForInvestigation.mockResolvedValue({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED" });
  procedures.getProceduresForBill.mockResolvedValue([test()]);
  doctors.findByUserId.mockResolvedValue(7);
  repo.insertOrder.mockResolvedValue(30);
  repo.getForUpdate.mockResolvedValue(order());
  for (const f of ["markCollected", "saveResult", "markApproved", "markReviewed", "markCancelled"]) repo[f].mockResolvedValue(true);
});

authorizationCases({ name: "ipInvestigationService.order", right: "IP.INVEST.ORDER.ADD", call: (a) => ipInvestigationService.order(a, { admissionId: 70, procedureIds: [4], priority: "ROUTINE" }), untouched: () => expect(repo.insertOrder).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInvestigationService.collect", right: "IP.INVEST.COLLECT.ADD", call: (a) => ipInvestigationService.collect(a, 30, {}), untouched: () => expect(repo.markCollected).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInvestigationService.enterResult", right: "IP.INVEST.RESULT.ADD", call: (a) => { repo.getForUpdate.mockResolvedValue(order({ status: "COLLECTED" })); return ipInvestigationService.enterResult(a, 30, { resultText: "x", flag: "NORMAL" }); }, untouched: () => expect(repo.saveResult).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInvestigationService.approve", right: "IP.INVEST.APPROVE.ADD", call: (a) => { repo.getForUpdate.mockResolvedValue(order({ status: "RESULTED" })); return ipInvestigationService.approve(a, 30); }, untouched: () => expect(repo.markApproved).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInvestigationService.review", right: "IP.INVEST.REVIEW.ADD", call: (a) => { repo.getForUpdate.mockResolvedValue(order({ status: "APPROVED" })); return ipInvestigationService.review(a, 30, {}); }, untouched: () => expect(repo.markReviewed).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInvestigationService.cancel", right: "IP.INVEST.CANCEL.ADD", call: (a) => ipInvestigationService.cancel(a, 30, { reason: "Wrong test" }), untouched: () => expect(repo.markCancelled).not.toHaveBeenCalled() });

describe("order", () => {
  it("saves one order per test with the priority, in one transaction, and audits each", async () => {
    procedures.getProceduresForBill.mockResolvedValue([test(), test({ id: 5, code: "XR", name: "Chest X-ray", groupName: "Radiology" })]);
    repo.insertOrder.mockResolvedValueOnce(30).mockResolvedValueOnce(31);
    const r = await ipInvestigationService.order(user, { admissionId: 70, procedureIds: [4, 5, 4], priority: "STAT", clinicalNotes: "Fever" });
    expect(r).toEqual({ ids: [30, 31] });
    expect(repo.insertOrder).toHaveBeenCalledWith(expect.objectContaining({ procedureId: 4, priority: "STAT", clinicalNotes: "Fever", doctorId: 7, orderedBy: user.id }), TX);
    expect(auditService.record).toHaveBeenCalledTimes(2);
  });
  it("refuses an item that is not an investigation, an admission that does not stand, and another campus", async () => {
    procedures.getProceduresForBill.mockResolvedValue([test({ groupIsInvestigation: false })]);
    await expect(ipInvestigationService.order(user, { admissionId: 70, procedureIds: [4], priority: "ROUTINE" })).rejects.toThrow(/not an investigation/);
    repo.getAdmissionForInvestigation.mockResolvedValue({ id: 70, campusId: 1, ipNo: "X", status: "DISCHARGED" });
    await expect(ipInvestigationService.order(user, { admissionId: 70, procedureIds: [4], priority: "ROUTINE" })).rejects.toThrow(/stands/);
    repo.getAdmissionForInvestigation.mockResolvedValue({ id: 70, campusId: 2, ipNo: "X", status: "ADMITTED" });
    await expect(ipInvestigationService.order(user, { admissionId: 70, procedureIds: [4], priority: "ROUTINE" })).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND" });
  });
});

describe("the steps", () => {
  it("collecting fixes the master's rate of the day; only a waiting test can be collected", async () => {
    await ipInvestigationService.collect(user, 30, { sampleNote: "Blood" });
    expect(repo.markCollected).toHaveBeenCalledWith(30, { userId: user.id, sampleNote: "Blood", rate: "350.00" }, TX);
    repo.getForUpdate.mockResolvedValue(order({ status: "COLLECTED" }));
    await expect(ipInvestigationService.collect(user, 30, {})).rejects.toThrow(/waiting/);
  });
  it("a result needs a collected test and can be changed until approved; the audit never holds the text", async () => {
    repo.getForUpdate.mockResolvedValue(order({ status: "COLLECTED" }));
    await ipInvestigationService.enterResult(user, 30, { resultText: "Hb 9.1", flag: "ABNORMAL" });
    const entry = auditService.record.mock.calls[0][0];
    expect(JSON.stringify(entry)).not.toContain("Hb 9.1");
    repo.getForUpdate.mockResolvedValue(order({ status: "ORDERED" }));
    await expect(ipInvestigationService.enterResult(user, 30, { resultText: "x", flag: "NORMAL" })).rejects.toThrow(/sample is collected/);
    repo.getForUpdate.mockResolvedValue(order({ status: "APPROVED" }));
    await expect(ipInvestigationService.enterResult(user, 30, { resultText: "x", flag: "NORMAL" })).rejects.toThrow(/until the report is approved/);
  });
  it("approve needs a result; review needs an approved, not yet reviewed report", async () => {
    await expect(ipInvestigationService.approve(user, 30)).rejects.toThrow(/result entered/);
    repo.getForUpdate.mockResolvedValue(order({ status: "RESULTED" }));
    await ipInvestigationService.approve(user, 30);
    expect(repo.markApproved).toHaveBeenCalledWith(30, { userId: user.id }, TX);
    repo.getForUpdate.mockResolvedValue(order({ status: "APPROVED", reviewedAt: "2026-12-04T10:00:00Z" }));
    await expect(ipInvestigationService.review(user, 30, {})).rejects.toThrow(/not reviewed yet/);
    repo.getForUpdate.mockResolvedValue(order({ status: "APPROVED" }));
    await ipInvestigationService.review(user, 30, { note: "Noted" });
    expect(repo.markReviewed).toHaveBeenCalledWith(30, { userId: user.id, note: "Noted" }, TX);
  });
  it("a cancellation needs the reason and is only possible before the result; an order of another campus is not found", async () => {
    repo.getForUpdate.mockResolvedValue(order({ status: "RESULTED" }));
    await expect(ipInvestigationService.cancel(user, 30, { reason: "Wrong test" })).rejects.toThrow(/before its result/);
    repo.getForUpdate.mockResolvedValue(order({ status: "COLLECTED" }));
    await ipInvestigationService.cancel(user, 30, { reason: "Wrong test" });
    expect(repo.markCancelled).toHaveBeenCalledWith(30, { userId: user.id, reason: "Wrong test" }, TX);
    repo.getForUpdate.mockResolvedValue(order({ campusId: 2 }));
    await expect(ipInvestigationService.cancel(user, 30, { reason: "Wrong test" })).rejects.toMatchObject({ code: "IP_INVESTIGATION_NOT_FOUND" });
  });
  it("two people doing the same step: the second is told", async () => {
    repo.markCollected.mockResolvedValue(false);
    await expect(ipInvestigationService.collect(user, 30, {})).rejects.toThrow(/just handled/);
  });
});

describe("validation", () => {
  it("an order needs tests and a known priority; a result needs text and a flag", () => {
    expect(orderSchema.safeParse({ admissionId: "70", procedureIds: [], priority: "ROUTINE" }).success).toBe(false);
    expect(orderSchema.safeParse({ admissionId: "70", procedureIds: ["4", "5"], priority: "SOON" }).success).toBe(false);
    expect(orderSchema.parse({ admissionId: "70", procedureIds: ["4"], priority: "URGENT", clinicalNotes: "" })).toMatchObject({ procedureIds: [4], clinicalNotes: null });
    expect(resultSchema.safeParse({ resultText: " ", flag: "NORMAL" }).success).toBe(false);
    expect(resultSchema.safeParse({ resultText: "ok", flag: "MAYBE" }).success).toBe(false);
  });
});

authorizationCases({ name: "ipInvestigationService.bill", right: "IP.INVEST.ORDER.ADD", call: (a) => ipInvestigationService.bill(grantAlso(a, ["IP.INVEST.COLLECT.ADD"]), { admissionId: 70, procedureIds: [4] }), untouched: () => expect(repo.insertOrder).not.toHaveBeenCalled() });

describe("direct billing", () => {
  it("saves and charges each test at the master's rate in one transaction", async () => {
    await expect(ipInvestigationService.bill(user, { admissionId: 70, procedureIds: [4] })).resolves.toEqual({ ids: [30] });
    expect(repo.markCollected).toHaveBeenCalledWith(30, { userId: user.id, sampleNote: null, rate: "350.00" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_INVESTIGATION_BILLED" }), TX);
  });

  it("needs the right to mark a test done as well", async () => {
    const orderer = makeActor({ permissions: ["IP.INVEST.VIEW", "IP.INVEST.ORDER.ADD"] });
    await expect(ipInvestigationService.bill(orderer, { admissionId: 70, procedureIds: [4] })).rejects.toThrow();
    expect(repo.insertOrder).not.toHaveBeenCalled();
  });

  it("totals only what is charged", async () => {
    repo.listForAdmission.mockResolvedValue([{ id: 1, status: "COLLECTED", rate: "300.00" }, { id: 2, status: "CANCELLED", rate: "200.00" }, { id: 3, status: "ORDERED", rate: null }]);
    procedures.listProcedures.mockResolvedValue([]);
    await expect(ipInvestigationService.billing(user, 70)).resolves.toMatchObject({ total: "300.00", rights: { add: true, cancel: true } });
  });
});
