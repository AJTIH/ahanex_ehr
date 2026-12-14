import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn(async () => 4) }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForDischarge: vi.fn() } }));
vi.mock("@/features/ip-discharge/repositories/ipDischargeRepository", () => ({ activeMedicineLines: vi.fn(async () => []), investigationResults: vi.fn(async () => []), servicesGiven: vi.fn(async () => []) }));
vi.mock("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository", () => ({ getLive: vi.fn(), setSummaryApproved: vi.fn() }));
vi.mock("@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository", () => ({ getByAdmission: vi.fn(), saveDraft: vi.fn(), approve: vi.fn(), list: vi.fn() }));

const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const entries = await import("@/features/ip-discharge-entry/repositories/ipDischargeEntryRepository");
const summaries = await import("@/features/ip-discharge-summary/repositories/ipDischargeSummaryRepository");
const { ipDischargeSummaryService } = await import("@/features/ip-discharge-summary/services/ipDischargeSummaryService");

const doctor = makeActor({ id: 91, permissions: ["IP.DISCHARGE.ADD", "IP.DISCHARGE.APPROVE.ADD", "IP.DISCHARGESUM.VIEW"] });
const admitted = { id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", patient: { fullName: "A", uhid: "U1" } };
const written = { id: 8, status: "DRAFT", finalDiagnosis: "Viral fever", hospitalCourse: "Settled.", conditionAtDischarge: "Stable", followUp: "Review in 5 days" };

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForDischarge.mockResolvedValue(admitted);
  entries.getLive.mockResolvedValue(null);
  summaries.getByAdmission.mockResolvedValue(null);
});

authorizationCases({ name: "ipDischargeSummaryService.save", right: "IP.DISCHARGE.ADD", call: (a) => ipDischargeSummaryService.save(a, 70, { finalDiagnosis: "x" }), untouched: () => expect(summaries.saveDraft).not.toHaveBeenCalled() });
authorizationCases({ name: "ipDischargeSummaryService.approve", right: "IP.DISCHARGE.APPROVE.ADD", call: async (a) => { entries.getLive.mockResolvedValue({ id: 5 }); summaries.getByAdmission.mockResolvedValue(written); summaries.approve.mockResolvedValue(true); return ipDischargeSummaryService.approve(a, 70); }, untouched: () => expect(summaries.approve).not.toHaveBeenCalled() });

describe("save", () => {
  it("can be written before the discharge", async () => {
    await ipDischargeSummaryService.save(doctor, 70, { finalDiagnosis: "Viral fever" });
    expect(summaries.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ admissionId: 70, doctorId: 4 }), expect.anything());
  });
  it("cannot change after approval, nor for a patient who is neither admitted nor discharged with an entry", async () => {
    summaries.getByAdmission.mockResolvedValue({ ...written, status: "APPROVED" });
    await expect(ipDischargeSummaryService.save(doctor, 70, { finalDiagnosis: "x" })).rejects.toThrow("after it is approved");
    summaries.getByAdmission.mockResolvedValue(null);
    ipAdmissionService.admissionForDischarge.mockResolvedValue({ ...admitted, status: "DISCHARGED" });
    await expect(ipDischargeSummaryService.save(doctor, 70, { finalDiagnosis: "x" })).rejects.toThrow("discharge entry");
  });
});

describe("approve", () => {
  it("is refused before the discharge entry", async () => {
    summaries.getByAdmission.mockResolvedValue(written);
    await expect(ipDischargeSummaryService.approve(doctor, 70)).rejects.toThrow("only after the discharge entry");
    expect(summaries.approve).not.toHaveBeenCalled();
  });
  it("needs a written summary with the required sections", async () => {
    entries.getLive.mockResolvedValue({ id: 5 });
    await expect(ipDischargeSummaryService.approve(doctor, 70)).rejects.toThrow("Write the discharge summary first.");
    summaries.getByAdmission.mockResolvedValue({ ...written, hospitalCourse: "" });
    await expect(ipDischargeSummaryService.approve(doctor, 70)).rejects.toThrow("Hospital course");
  });
  it("approves after the entry and finishes the summary step", async () => {
    entries.getLive.mockResolvedValue({ id: 5 });
    summaries.getByAdmission.mockResolvedValue(written);
    summaries.approve.mockResolvedValue(true);
    await ipDischargeSummaryService.approve(doctor, 70);
    expect(summaries.approve).toHaveBeenCalledWith(70, 91, expect.anything());
    expect(entries.setSummaryApproved).toHaveBeenCalledWith(70, expect.anything());
  });
});
