import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ findByUserId: vi.fn() }));
vi.mock("@/features/assessment/services/assessmentService", () => ({ assessmentService: { summaryForVisit: vi.fn(async () => null) } }));
vi.mock("@/features/ip-admission/services/ipAdmissionService", () => ({ ipAdmissionService: { admissionForChart: vi.fn() } }));
vi.mock("@/features/ip-bed/services/ipBedService", () => ({ ipBedService: { forAdmission: vi.fn(async () => ({ current: null, stays: [] })) } }));
vi.mock("@/features/ip-chart/repositories/ipChartRepository", () => ({ insertEntry: vi.fn(), listEntries: vi.fn(), closeEntry: vi.fn() }));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
const repo = await import("@/features/ip-chart/repositories/ipChartRepository");
const { auditService } = await import("@/services/auditService");
const { ipChartService } = await import("@/features/ip-chart/services/ipChartService");

const ALL = ["IP.CHART.ACCESS", "IP.CHART.VIEW", "IP.NURSING.ADD", "IP.ROUND.ADD", "IP.DIET.ADD"];
const nurse = makeActor({ id: 70, permissions: ["IP.CHART.ACCESS", "IP.CHART.VIEW", "IP.NURSING.ADD"] });
const doctor = makeActor({ id: 71, permissions: ["IP.CHART.ACCESS", "IP.CHART.VIEW", "IP.ROUND.ADD", "IP.DIET.ADD"] });
const manager = makeActor({ id: 72, permissions: ALL });

const admission = (extra = {}) => ({ id: 70, campusId: 1, ipNo: "IP000001", status: "ADMITTED", visitId: null, admittedAt: "2020-01-01T00:00:00.000Z", patient: {}, ...extra });
const vitals = (extra = {}) => ({ recordedDate: "", recordedTime: "", pulse: "88", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  ipAdmissionService.admissionForChart.mockResolvedValue(admission());
  repo.listEntries.mockResolvedValue([]);
  repo.insertEntry.mockResolvedValue(500);
  repo.closeEntry.mockResolvedValue(true);
  doctors.findByUserId.mockResolvedValue(7);
});

authorizationCases({ name: "ipChartService.get", right: "IP.CHART.VIEW", call: (a) => ipChartService.get(a, 70), untouched: () => expect(repo.listEntries).not.toHaveBeenCalled() });
authorizationCases({ name: "ipChartService.add vitals", right: "IP.NURSING.ADD", call: (a) => ipChartService.add(a, 70, "vitals", vitals()), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipChartService.add diet", right: "IP.DIET.ADD", call: (a) => ipChartService.add(a, 70, "diet", { dietType: "SOFT", startDate: "2026-12-05" }), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });
authorizationCases({ name: "ipChartService.add round", right: "IP.ROUND.ADD", call: (a) => ipChartService.add(a, 70, "doctorRounds", { findings: "Better", recordedDate: "", recordedTime: "" }), untouched: () => expect(repo.insertEntry).not.toHaveBeenCalled() });

describe("get", () => {
  it("returns every section, what the user may add, and audits the read", async () => {
    const chart = await ipChartService.get(nurse, 70);
    expect(Object.keys(chart.entries)).toEqual(["vitals", "intakeOutput", "doctorRounds", "nursingNotes", "carePlan", "woundCare", "diet", "fallRisk", "handover"]);
    expect(chart.rights.vitals.add).toBe(true);
    expect(chart.rights.doctorRounds.add).toBe(false);
    expect(chart.rights.diet.add).toBe(false);
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_CHART_VIEWED", entityId: 70 }));
  });
  it("is a 404 for an admission of another campus, and gives nobody the right to add on a cancelled admission", async () => {
    ipAdmissionService.admissionForChart.mockResolvedValue(null);
    await expect(ipChartService.get(nurse, 70)).rejects.toMatchObject({ code: "ADMISSION_NOT_FOUND", status: 404 });
    ipAdmissionService.admissionForChart.mockResolvedValue(admission({ status: "CANCELLED" }));
    expect((await ipChartService.get(manager, 70)).rights.vitals.add).toBe(false);
  });
});

describe("add", () => {
  it("saves the entry with its time, the campus and the author, and audits the section (not the values)", async () => {
    expect(await ipChartService.add(nurse, 70, "vitals", vitals())).toEqual({ id: 500 });
    expect(repo.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ key: "vitals" }), expect.objectContaining({ campusId: 1, admissionId: 70, createdBy: nurse.id, doctorId: null }), TX);
    const audit = auditService.record.mock.calls.at(-1)[0];
    expect(audit).toMatchObject({ eventType: "IP_CHART_ENTRY_ADDED", entityType: "ip_vitals", entityId: 500 });
    expect(JSON.stringify(audit)).not.toContain("88");
  });

  it("works out the fall risk from the four ticks on the server", async () => {
    await ipChartService.add(nurse, 70, "fallRisk", { recordedDate: "", recordedTime: "", fallHistory: true, walkingDifficulty: true, dizziness: true, needsAssistance: false, precautions: "" });
    expect(repo.insertEntry.mock.calls[0][1].derived).toEqual({ riskLevel: "HIGH" });
  });

  it("a round needs a login linked to a doctor, and takes that doctor", async () => {
    await ipChartService.add(doctor, 70, "doctorRounds", { findings: "Better", plan: "", recordedDate: "", recordedTime: "" });
    expect(repo.insertEntry.mock.calls[0][1].doctorId).toBe(7);
    doctors.findByUserId.mockResolvedValue(null);
    await expect(ipChartService.add(doctor, 70, "doctorRounds", { findings: "Better", recordedDate: "", recordedTime: "" })).rejects.toMatchObject({ status: 403 });
  });

  it("refuses a time before the admission or in the future, a cancelled admission, and an unknown section", async () => {
    await expect(ipChartService.add(nurse, 70, "vitals", vitals({ recordedDate: "2019-12-31", recordedTime: "10:00" }))).rejects.toThrow(/before the admission/);
    await expect(ipChartService.add(nurse, 70, "vitals", vitals({ recordedDate: "2999-01-01", recordedTime: "10:00" }))).rejects.toThrow(/future/);
    ipAdmissionService.admissionForChart.mockResolvedValue(admission({ status: "CANCELLED" }));
    await expect(ipChartService.add(nurse, 70, "vitals", vitals())).rejects.toThrow(/cancelled/);
    await expect(ipChartService.add(nurse, 70, "secrets", {})).rejects.toMatchObject({ code: "CHART_SECTION_NOT_FOUND" });
    expect(repo.insertEntry).not.toHaveBeenCalled();
  });
});

describe("close", () => {
  it("ends a diet order or a care-plan item, audited", async () => {
    await ipChartService.close(doctor, 70, "diet", 9, { note: "Diet changed" });
    expect(repo.closeEntry).toHaveBeenCalledWith(expect.objectContaining({ key: "diet" }), { admissionId: 70, id: 9, userId: doctor.id, note: "Diet changed" }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_CHART_ENTRY_CLOSED", entityType: "ip_diet_orders", entityId: 9 }), TX);
  });
  it("refuses a section that cannot be closed and an entry that is not open", async () => {
    await expect(ipChartService.close(nurse, 70, "vitals", 9, {})).rejects.toMatchObject({ code: "CHART_SECTION_NOT_FOUND" });
    repo.closeEntry.mockResolvedValue(false);
    await expect(ipChartService.close(nurse, 70, "carePlan", 9, {})).rejects.toMatchObject({ status: 409 });
  });
});
