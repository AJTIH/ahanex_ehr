import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn() }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn(), markDischarged: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { releaseForDischarge: vi.fn() } }));
vi.mock("@/features/ip-room-rent/services/roomRentService", () => ({ roomRentService: { finalizeInTransaction: vi.fn() } }));
vi.mock("@/features/ip-bill/services/ipBillService", () => ({ ipBillService: { latestFinalBill: vi.fn(), accountInTransaction: vi.fn(), finalBillInTransaction: vi.fn() } }));
vi.mock("@/features/ip-discharge/repositories/ipDischargeRepository", () => ({
  getLive: vi.fn(),
  insert: vi.fn(),
  saveSummary: vi.fn(),
  approve: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  listClearances: vi.fn(),
  insertClearance: vi.fn(),
  openWork: vi.fn(),
  activeMedicineLines: vi.fn(),
  investigationResults: vi.fn(),
  servicesGiven: vi.fn(),
  listStanding: vi.fn(),
  listRecentlyDischarged: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");
const { ipBillService } = await import("@/features/ip-bill/services/ipBillService");
const repo = await import("@/features/ip-discharge/repositories/ipDischargeRepository");
const { auditService } = await import("@/services/auditService");
const { ipDischargeService } = await import("@/features/ip-discharge/services/ipDischargeService");

const ALL = ["IP.DISCHARGE.ACCESS", "IP.DISCHARGE.VIEW", "IP.DISCHARGE.ADD", "IP.DISCHARGE.APPROVE.ADD", "IP.DISCHARGE.NURSING.ADD", "IP.DISCHARGE.PHARMACY.ADD", "IP.DISCHARGE.BILLING.ADD", "IP.DISCHARGE.COMPLETE.ADD", "IP.DISCHARGE.OVERRIDE.ADD", "IP.DISCHARGE.PRINT"];
const boss = makeActor({ id: 98, permissions: ALL });
const noOverride = makeActor({ id: 99, permissions: ALL.filter((c) => c !== "IP.DISCHARGE.OVERRIDE.ADD") });

const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", insuranceType: "CASH", provisionalDiagnosis: "Pneumonia", admissionReason: "Fever", patient: { fullName: "A B", uhid: "UH1" }, ...extra });
const discharge = (extra = {}) => ({ id: 5, admissionId: 70, type: "NORMAL", status: "APPROVED", finalDiagnosis: "Pneumonia", hospitalCourse: "Recovered", conditionAtDischarge: "Stable", followUp: "In a week", ...extra });
const account = (balance = 0, depositHeld = 0) => ({ admission: admission(), categories: [], account: { netPayable: "1000.00", gross: "1000.00", paise: { balance, depositHeld } } });
const finalBill = (extra = {}) => ({ id: 3, billNo: "FB000001", netPayable: "1000.00", gross: "1000.00", ...extra });
const clearance = (kind, extra = {}) => ({ kind, overrideReason: null, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue(admission());
  repo.getLive.mockResolvedValue(discharge());
  repo.openWork.mockResolvedValue({ investigations: 0, serviceOrders: 0 });
  repo.listClearances.mockResolvedValue([clearance("NURSING"), clearance("PHARMACY"), clearance("BILLING")]);
  repo.insertClearance.mockResolvedValue(true);
  repo.complete.mockResolvedValue(true);
  repo.approve.mockResolvedValue(true);
  repo.saveSummary.mockResolvedValue(true);
  repo.cancel.mockResolvedValue(true);
  repo.insert.mockResolvedValue(5);
  repo.activeMedicineLines.mockResolvedValue([]);
  ipBillService.latestFinalBill.mockResolvedValue(finalBill());
  ipBillService.accountInTransaction.mockResolvedValue(account());
  ipBillService.finalBillInTransaction.mockResolvedValue({ id: 4, billNo: "FB000002" });
  roomRentService.finalizeInTransaction.mockResolvedValue({ added: 0, missing: [] });
  doctors.findByUserId.mockResolvedValue(7);
});

authorizationCases({ name: "ipDischargeService.initiate", right: "IP.DISCHARGE.ADD", call: (a) => { repo.getLive.mockResolvedValue(null); return ipDischargeService.initiate(a, { admissionId: 70, type: "NORMAL" }); }, untouched: () => expect(repo.insert).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeService.approve", right: "IP.DISCHARGE.APPROVE.ADD", call: (a) => { repo.getLive.mockResolvedValue(discharge({ status: "INITIATED" })); return ipDischargeService.approve(a, 70); }, untouched: () => expect(repo.approve).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeService.complete", right: "IP.DISCHARGE.COMPLETE.ADD", call: (a) => ipDischargeService.complete(a, 70, {}), untouched: () => expect(repo.complete).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeService.makeFinalBill", right: "IP.DISCHARGE.BILLING.ADD", call: (a) => ipDischargeService.makeFinalBill(a, 70), untouched: () => expect(ipBillService.finalBillInTransaction).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeService.printDocument", right: "IP.DISCHARGE.PRINT", call: (a) => ipDischargeService.printDocument(a, 70), untouched: () => expect(repo.getLive).not.toHaveBeenCalled() });

describe("initiate", () => {
  it("starts with what the record holds, in one transaction, and audits", async () => {
    repo.getLive.mockResolvedValue(null);
    repo.activeMedicineLines.mockResolvedValue([{ itemName: "Paracetamol", dose: "500 mg", route: "ORAL", frequency: "1-0-1", durationDays: 3, timing: "AFTER", instructions: null }]);
    const r = await ipDischargeService.initiate(boss, { admissionId: 70, type: "DOR", typeNote: "Family request" });
    expect(r).toEqual({ id: 5, admissionId: 70 });
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ type: "DOR", doctorId: 7, finalDiagnosis: "Pneumonia", presentingComplaints: "Fever", dischargeMedications: "Paracetamol 500 mg (oral) 1-0-1 for 3 days, after food" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_DISCHARGE_STARTED" }), TX);
  });
  it("refuses an admission that does not stand, and a second discharge", async () => {
    ipAdmissionService.admissionForDischarge.mockResolvedValue(admission({ status: "DISCHARGED" }));
    await expect(ipDischargeService.initiate(boss, { admissionId: 70, type: "NORMAL" })).rejects.toThrow(/admitted/);
    ipAdmissionService.admissionForDischarge.mockResolvedValue(admission());
    await expect(ipDischargeService.initiate(boss, { admissionId: 70, type: "NORMAL" })).rejects.toThrow(/already under way/);
  });
});

describe("summary and approval", () => {
  it("the summary changes only before the approval; the audit never holds the text", async () => {
    repo.getLive.mockResolvedValue(discharge({ status: "INITIATED" }));
    await ipDischargeService.saveSummary(boss, 70, { finalDiagnosis: "Secret text" });
    expect(JSON.stringify(auditService.record.mock.calls[0][0])).not.toContain("Secret text");
    repo.getLive.mockResolvedValue(discharge({ status: "APPROVED" }));
    await expect(ipDischargeService.saveSummary(boss, 70, {})).rejects.toThrow(/after the doctor/);
  });
  it("the doctor approves only a written summary", async () => {
    repo.getLive.mockResolvedValue(discharge({ status: "INITIATED", hospitalCourse: "" }));
    await expect(ipDischargeService.approve(boss, 70)).rejects.toThrow(/Hospital course/);
    repo.getLive.mockResolvedValue(discharge({ status: "INITIATED" }));
    await ipDischargeService.approve(boss, 70);
    expect(repo.approve).toHaveBeenCalledWith(5, boss.id, TX);
  });
});

describe("clearances", () => {
  it("each clearance needs its own right", async () => {
    const nurse = makeActor({ id: 40, permissions: ["IP.DISCHARGE.NURSING.ADD"] });
    await ipDischargeService.clear(nurse, 70, { kind: "NURSING" });
    await expect(ipDischargeService.clear(nurse, 70, { kind: "PHARMACY" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertClearance).toHaveBeenCalledTimes(1);
  });
  it("billing is cleared when the account is clear and the final bill matches; otherwise only with the override right and a reason", async () => {
    await ipDischargeService.clear(boss, 70, { kind: "BILLING" });
    expect(repo.insertClearance).toHaveBeenCalledWith(expect.objectContaining({ kind: "BILLING", overrideReason: null }), TX);
    ipBillService.accountInTransaction.mockResolvedValue(account(500, 0));
    await expect(ipDischargeService.clear(boss, 70, { kind: "BILLING" })).rejects.toThrow(/money is still owed/);
    await expect(ipDischargeService.clear(noOverride, 70, { kind: "BILLING", overrideReason: "Family will pay tomorrow" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await ipDischargeService.clear(boss, 70, { kind: "BILLING", overrideReason: "Family will pay tomorrow" });
    expect(repo.insertClearance).toHaveBeenLastCalledWith(expect.objectContaining({ overrideReason: "Family will pay tomorrow" }), TX);
  });
  it("refuses a stale final bill, an insurance clearance on a cash admission and a clearance given twice", async () => {
    ipBillService.latestFinalBill.mockResolvedValue(finalBill({ netPayable: "900.00" }));
    await expect(ipDischargeService.clear(boss, 70, { kind: "BILLING" })).rejects.toThrow(/out of date/);
    await expect(ipDischargeService.clear(boss, 70, { kind: "INSURANCE" })).rejects.toThrow(/cash admission/);
    repo.insertClearance.mockResolvedValue(false);
    await expect(ipDischargeService.clear(boss, 70, { kind: "NURSING" })).rejects.toThrow(/already been given/);
  });
});

describe("complete", () => {
  it("finishes the rent, releases the bed, discharges the admission and the discharge, in one transaction", async () => {
    const r = await ipDischargeService.complete(boss, 70, {});
    expect(r).toEqual({ id: 5, admissionId: 70 });
    expect(roomRentService.finalizeInTransaction).toHaveBeenCalledWith(boss, TX, 70);
    expect(ipBedService.releaseForDischarge).toHaveBeenCalledWith(boss, TX, 70);
    expect(ipAdmissionService.markDischarged).toHaveBeenCalledWith(boss, TX, 70, { type: "NORMAL" });
    expect(repo.complete).toHaveBeenCalledWith(5, { userId: boss.id, overrideReason: null }, TX);
  });
  it("needs the doctor's approval first", async () => {
    repo.getLive.mockResolvedValue(discharge({ status: "INITIATED" }));
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/not approved/);
    expect(ipBedService.releaseForDischarge).not.toHaveBeenCalled();
  });
  it("is stopped by open tests, missing clearances, a stale final bill and an open account", async () => {
    repo.openWork.mockResolvedValue({ investigations: 2, serviceOrders: 0 });
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/2 investigations/);
    repo.openWork.mockResolvedValue({ investigations: 0, serviceOrders: 0 });
    repo.listClearances.mockResolvedValue([clearance("NURSING")]);
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/Pharmacy clearance, Billing clearance/);
    repo.listClearances.mockResolvedValue([clearance("NURSING"), clearance("PHARMACY"), clearance("BILLING")]);
    ipBillService.latestFinalBill.mockResolvedValue(finalBill({ netPayable: "900.00" }));
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/Make the final bill again/);
    ipBillService.latestFinalBill.mockResolvedValue(finalBill());
    ipBillService.accountInTransaction.mockResolvedValue(account(250, 0));
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/money is still owed/);
    expect(ipBedService.releaseForDischarge).not.toHaveBeenCalled();
  });
  it("a patient who left can be discharged with things open, only with the override right and a reason, which is recorded", async () => {
    repo.listClearances.mockResolvedValue([]);
    ipBillService.accountInTransaction.mockResolvedValue(account(250, 0));
    await expect(ipDischargeService.complete(noOverride, 70, { overrideReason: "Patient absconded" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await ipDischargeService.complete(boss, 70, { overrideReason: "Patient absconded" });
    expect(repo.complete).toHaveBeenCalledWith(5, { userId: boss.id, overrideReason: "Patient absconded" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_DISCHARGE_COMPLETED", newValues: expect.objectContaining({ override: true }) }), TX);
  });
  it("a discharge already completed cannot be completed again", async () => {
    repo.getLive.mockResolvedValue(discharge({ status: "COMPLETED" }));
    await expect(ipDischargeService.complete(boss, 70, {})).rejects.toThrow(/already been discharged/);
  });
});

describe("cancel and final bill", () => {
  it("a discharge is cancelled with its reason", async () => {
    await ipDischargeService.cancel(boss, 70, { reason: "Patient worsened" });
    expect(repo.cancel).toHaveBeenCalledWith(5, { userId: boss.id, reason: "Patient worsened" }, TX);
  });
  it("the final bill finishes the room rent first, and needs a discharge under way", async () => {
    const r = await ipDischargeService.makeFinalBill(boss, 70);
    expect(r.billNo).toBe("FB000002");
    expect(roomRentService.finalizeInTransaction.mock.invocationCallOrder[0]).toBeLessThan(ipBillService.finalBillInTransaction.mock.invocationCallOrder[0]);
    repo.getLive.mockResolvedValue(null);
    await expect(ipDischargeService.makeFinalBill(boss, 70)).rejects.toThrow(/No discharge has been started/);
  });
});
