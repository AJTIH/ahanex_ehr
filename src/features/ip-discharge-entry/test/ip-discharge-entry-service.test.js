import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn(), markDischarged: vi.fn(), reopenDischarged: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { releaseForDischarge: vi.fn() } }));
vi.mock("@/features/ip-room-rent/services/roomRentService", () => ({ roomRentService: { finalizeInTransaction: vi.fn() } }));
vi.mock("@/features/ip-service/services/ipServiceService", () => ({ ipServiceService: { cancelOrder: vi.fn() } }));
vi.mock("@/features/ip-investigation/services/ipInvestigationService", () => ({ ipInvestigationService: { cancel: vi.fn() } }));
vi.mock("@/features/ip-medicine/services/ipMedicineService", () => ({ ipMedicineService: { stop: vi.fn() } }));
vi.mock("@/features/ip-inpatient/repositories/ipInpatientRepository", () => ({ listInpatients: vi.fn(), listWardRooms: vi.fn(), listDoctorsWithInpatients: vi.fn(), getInpatient: vi.fn() }));
vi.mock("@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository", () => ({ getByAdmission: vi.fn(), reopen: vi.fn() }));
vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(), insert: vi.fn(), markReversed: vi.fn(), pendingRequests: vi.fn(), listEntries: vi.fn() }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const { ipBedService } = await import("@/features/ip-bed/services/ipBedService");
const { roomRentService } = await import("@/features/ip-room-rent/services/roomRentService");
const { ipServiceService } = await import("@/features/ip-service/services/ipServiceService");
const { ipInvestigationService } = await import("@/features/ip-investigation/services/ipInvestigationService");
const { ipMedicineService } = await import("@/features/ip-medicine/services/ipMedicineService");
const summaries = await import("@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository");
const entries = await import("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository");
const { ipDischargeEntryService } = await import("@/features/ip-discharge-entry/services/ipDischargeEntryService");

const nurse = makeActor({ id: 90, permissions: ["IP.DISCHARGE.VIEW", "IP.DISCHARGE.COMPLETE.ADD"] });
const admission = { id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", admittedAt: "2026-12-01T05:00:00.000Z", insuranceType: "CASH" };
const input = { type: "NORMAL", dischargedAt: "2026-12-05T10:30" };

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue(admission);
  entries.getLive.mockResolvedValue(null);
  entries.pendingRequests.mockResolvedValue([]);
  entries.insert.mockResolvedValue(5);
  summaries.getByAdmission.mockResolvedValue(null);
});

authorizationCases({ name: "ipDischargeEntryService.enter", right: "IP.DISCHARGE.COMPLETE.ADD", call: (a) => ipDischargeEntryService.enter(a, 70, input), untouched: () => expect(entries.insert).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeEntryService.reverse", right: "IP.DISCHARGE.COMPLETE.ADD", call: async (a) => { entries.getLive.mockResolvedValue({ id: 5, type: "NORMAL", billingStatus: "PENDING" }); entries.markReversed.mockResolvedValue(true); return ipDischargeEntryService.reverse(a, 70, { reason: "Wrong patient" }); }, untouched: () => expect(entries.markReversed).not.toHaveBeenCalled() });

describe("enter", () => {
  it("finishes the rent to the discharge time, releases the bed, marks the admission discharged and saves the entry with its steps pending", async () => {
    await expect(ipDischargeEntryService.enter(nurse, 70, input)).resolves.toEqual({ id: 5, admissionId: 70, ipNo: "IP000001" });
    // 10:30 on the clinic's clock is 05:00 UTC
    const at = roomRentService.finalizeInTransaction.mock.calls[0][3];
    expect(at.toISOString()).toBe("2026-12-05T05:00:00.000Z");
    expect(ipBedService.releaseForDischarge).toHaveBeenCalled();
    expect(ipAdmissionService.markDischarged).toHaveBeenCalledWith(nurse, expect.anything(), 70, { type: "NORMAL", at: "2026-12-05 05:00:00.000" });
    expect(entries.insert).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, type: "NORMAL", summaryStatus: "PENDING", enteredBy: 90 }), expect.anything());
  });
  it("is refused while a request is still pending", async () => {
    entries.pendingRequests.mockResolvedValue([{ kind: "SERVICE", id: 1 }]);
    await expect(ipDischargeEntryService.enter(nurse, 70, input)).rejects.toThrow("still pending");
    expect(ipBedService.releaseForDischarge).not.toHaveBeenCalled();
    expect(entries.insert).not.toHaveBeenCalled();
  });
  it("is refused for a patient who is not admitted, one already entered, a time before the admission or in the future", async () => {
    ipAdmissionService.admissionForDischarge.mockResolvedValue({ ...admission, status: "DISCHARGED" });
    await expect(ipDischargeEntryService.enter(nurse, 70, input)).rejects.toThrow("admitted");
    ipAdmissionService.admissionForDischarge.mockResolvedValue(admission);
    entries.getLive.mockResolvedValue({ id: 1 });
    await expect(ipDischargeEntryService.enter(nurse, 70, input)).rejects.toMatchObject({ status: 409 });
    entries.getLive.mockResolvedValue(null);
    await expect(ipDischargeEntryService.enter(nurse, 70, { ...input, dischargedAt: "2026-11-30T10:00" })).rejects.toThrow("before the admission");
    await expect(ipDischargeEntryService.enter(nurse, 70, { ...input, dischargedAt: "2999-01-01T10:00" })).rejects.toThrow("future");
    expect(entries.insert).not.toHaveBeenCalled();
  });
  it("needs a reason and a real date and time", async () => {
    await expect(ipDischargeEntryService.enter(nurse, 70, { type: "NOPE", dischargedAt: "2026-12-05T10:30" })).rejects.toThrow();
    await expect(ipDischargeEntryService.enter(nurse, 70, { type: "NORMAL", dischargedAt: "2026-02-30T10:30" })).rejects.toThrow();
  });
});

describe("cancel pending", () => {
  const doctor = makeActor({ id: 91, permissions: ["IP.DISCHARGE.VIEW"] });
  it("hands each kind to the part that owns it, with the reason", async () => {
    entries.pendingRequests.mockResolvedValue([{ kind: "SERVICE", id: 1 }, { kind: "INVESTIGATION", id: 2 }, { kind: "MEDICINE", id: 3 }]);
    await ipDischargeEntryService.cancelPending(doctor, 70, { kind: "INVESTIGATION", id: 2, reason: "Not needed" });
    expect(ipInvestigationService.cancel).toHaveBeenCalledWith(doctor, 2, { reason: "Not needed" });
    await ipDischargeEntryService.cancelAllPending(doctor, 70, { reason: "Discharging" });
    expect(ipServiceService.cancelOrder).toHaveBeenCalledWith(doctor, 1, { reason: "Discharging" });
    expect(ipMedicineService.stop).toHaveBeenCalledWith(doctor, 3, { reason: "Discharging" });
  });
  it("refuses a request that is not pending any more", async () => {
    await expect(ipDischargeEntryService.cancelPending(doctor, 70, { kind: "SERVICE", id: 9, reason: "Not needed" })).rejects.toThrow("no longer pending");
    expect(ipServiceService.cancelOrder).not.toHaveBeenCalled();
  });
});

describe("reverse", () => {
  it("reopens the admission and the summary while no bill is made", async () => {
    entries.getLive.mockResolvedValue({ id: 5, type: "NORMAL", billingStatus: "PENDING" });
    entries.markReversed.mockResolvedValue(true);
    await ipDischargeEntryService.reverse(nurse, 70, { reason: "Wrong patient" });
    expect(ipAdmissionService.reopenDischarged).toHaveBeenCalled();
    expect(summaries.reopen).toHaveBeenCalledWith(70, expect.anything());
  });
  it("is refused once the discharge bill is made", async () => {
    entries.getLive.mockResolvedValue({ id: 5, billingStatus: "DONE" });
    await expect(ipDischargeEntryService.reverse(nurse, 70, { reason: "Wrong patient" })).rejects.toThrow("already made");
    expect(ipAdmissionService.reopenDischarged).not.toHaveBeenCalled();
  });
});
