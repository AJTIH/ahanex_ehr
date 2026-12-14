import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/consultation-fee/rules/fee-rules", () => ({ todayInClinic: vi.fn((now) => (now ? new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) : "2026-12-07")) }));
vi.mock("@/features/ip-advance/repositories/ipAdvanceRepository", () => ({ findStandingByNumber: vi.fn(), findStandingById: vi.fn(), hasLiveDischarge: vi.fn() }));
vi.mock("@/features/ip-inpatient/repositories/ipInpatientRepository", () => ({ listInpatients: vi.fn(async () => ({ rows: [{ admissionId: 1, ipNo: "IP000002" }], total: 1 })), listWardRooms: vi.fn(async () => []), listDoctorsWithInpatients: vi.fn(async () => []) }));
vi.mock("@/features/ip-part-bill/repositories/ipPartBillRepository", () => ({ listSources: vi.fn(), listEntriesUpTo: vi.fn() }));

const advanceRepo = await import("@/features/ip-advance/repositories/ipAdvanceRepository");
const repo = await import("@/features/ip-part-bill/repositories/ipPartBillRepository");
const { auditService } = await import("@/services/auditService");
const { ipPartBillService } = await import("@/features/ip-part-bill/services/ipPartBillService");

const ALL = ["IP.PARTBILL.ACCESS", "IP.PARTBILL.VIEW", "IP.PARTBILL.PRINT", "IP.ADVANCE.ADD"];
const desk = makeActor({ id: 80, permissions: ALL });
// Admitted on 2026-12-02 (clinic time).
const patient = { admissionId: 70, ipNo: "IP000001", uhid: "UH1", patientName: "A B", admittedAt: "2026-12-02T04:30:00.000Z" };
const room = { source: "ROOM_RENT", category: "Room rent", gross: "3000.00", discount: "0.00", net: "3000.00", lines: [{ date: "2026-12-03", description: "Room", amount: "3000.00" }] };

beforeEach(() => {
  vi.clearAllMocks();
  advanceRepo.findStandingByNumber.mockResolvedValue(patient);
  advanceRepo.findStandingById.mockResolvedValue(patient);
  advanceRepo.hasLiveDischarge.mockResolvedValue(false);
  repo.listSources.mockResolvedValue([room]);
  repo.listEntriesUpTo.mockResolvedValue([{ id: 1, entryType: "ADVANCE", amount: "1000.00", status: "ACTIVE" }]);
});

authorizationCases({ name: "ipPartBillService.forPatient", right: "IP.PARTBILL.VIEW", call: (a) => ipPartBillService.forPatient(a, "IP000001", undefined), untouched: () => expect(repo.listSources).not.toHaveBeenCalled() });
authorizationCases({ name: "ipPartBillService.forPrint", right: "IP.PARTBILL.PRINT", call: (a) => ipPartBillService.forPrint(a, 70, undefined), untouched: () => expect(repo.listSources).not.toHaveBeenCalled() });

describe("forPatient", () => {
  it("finds the patient, trims and upper-cases the number, and works out the part bill for today", async () => {
    const result = await ipPartBillService.forPatient(desk, "  ip000001 ", undefined);
    expect(advanceRepo.findStandingByNumber).toHaveBeenCalledWith(1, "IP000001");
    expect(repo.listSources).toHaveBeenCalledWith(70, "2026-12-07");
    expect(repo.listEntriesUpTo).toHaveBeenCalledWith(70, "2026-12-07");
    expect(result).toMatchObject({ found: true, upTo: "2026-12-07", admittedOn: "2026-12-02", blockedBy: null });
    expect(result.partBill.account).toMatchObject({ netPayable: "3000.00", received: "1000.00", payable: "2000.00" });
    expect(result.rights).toEqual({ print: true, advance: true });
  });

  it("counts through a past date the user asked for (review focus 1)", async () => {
    const result = await ipPartBillService.forPatient(desk, "IP000001", "2026-12-04");
    expect(result.upTo).toBe("2026-12-04");
    expect(repo.listSources).toHaveBeenCalledWith(70, "2026-12-04");
    expect(repo.listEntriesUpTo).toHaveBeenCalledWith(70, "2026-12-04");
  });

  it("falls back to today for a future date, a date before the admission or garbage, and never asks for other days' data (review focus 5)", async () => {
    for (const bad of ["2026-12-09", "2026-11-30", "abc", ["x", "y"], ""]) {
      repo.listSources.mockClear();
      expect((await ipPartBillService.forPatient(desk, "IP000001", bad)).upTo).toBe("2026-12-07");
      expect(repo.listSources).toHaveBeenCalledWith(70, "2026-12-07");
    }
  });

  it("says not found for a blank or unknown number", async () => {
    expect(await ipPartBillService.forPatient(desk, "  ", undefined)).toEqual({ found: false });
    advanceRepo.findStandingByNumber.mockResolvedValue(null);
    expect(await ipPartBillService.forPatient(desk, "x9", undefined)).toEqual({ found: false, number: "X9" });
    expect(repo.listSources).not.toHaveBeenCalled();
  });

  it("is refused once a discharge entry exists, without reading any charge (review focus 4)", async () => {
    advanceRepo.hasLiveDischarge.mockResolvedValue(true);
    const result = await ipPartBillService.forPatient(desk, "IP000001", undefined);
    expect(result).toMatchObject({ found: true, partBill: null, blockedBy: expect.stringMatching(/discharge entry exists/) });
    expect(repo.listSources).not.toHaveBeenCalled();
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("audits the open once, with the figures but no line detail", async () => {
    await ipPartBillService.forPatient(desk, "IP000001", "2026-12-05");
    expect(auditService.recordSafe).toHaveBeenCalledTimes(1);
    const entry = auditService.recordSafe.mock.calls[0][0];
    expect(entry).toMatchObject({ eventType: "IP_PART_BILL_VIEWED", entityId: 70, newValues: { upTo: "2026-12-05", net: "3000.00", payable: "2000.00" } });
    expect(JSON.stringify(entry)).not.toContain("Room");
  });

  it("does not offer Print or Take advance to a user without those rights", async () => {
    const viewer = makeActor({ id: 81, permissions: ["IP.PARTBILL.ACCESS", "IP.PARTBILL.VIEW"] });
    expect((await ipPartBillService.forPatient(viewer, "IP000001", undefined)).rights).toEqual({ print: false, advance: false });
  });
});

describe("forPrint", () => {
  it("returns the same figures and audits the print", async () => {
    const result = await ipPartBillService.forPrint(desk, "70", "2026-12-04");
    expect(result).toMatchObject({ upTo: "2026-12-04", patient });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_PART_BILL_PRINTED", entityId: 70 }));
  });

  it("does not find another campus's admission, a bad id or a discharged patient, and refuses a discharge entry", async () => {
    advanceRepo.findStandingById.mockResolvedValue(null);
    await expect(ipPartBillService.forPrint(desk, 70, undefined)).rejects.toMatchObject({ status: 404 });
    await expect(ipPartBillService.forPrint(desk, "abc", undefined)).rejects.toMatchObject({ status: 404 });
    advanceRepo.findStandingById.mockResolvedValue(patient);
    advanceRepo.hasLiveDischarge.mockResolvedValue(true);
    await expect(ipPartBillService.forPrint(desk, 70, undefined)).rejects.toMatchObject({ status: 409, code: "IP_PART_BILL_DISCHARGING" });
    expect(repo.listSources).not.toHaveBeenCalled();
  });
});

authorizationCases({ name: "ipPartBillService.admitted", right: "IP.PARTBILL.VIEW", call: (a) => ipPartBillService.admitted(a, {}), untouched: () => {} });

describe("admitted", () => {
  it("lists the admitted patients of the campus, 25 a page", async () => {
    await expect(ipPartBillService.admitted(desk, { q: "IP0" })).resolves.toMatchObject({ total: 1, page: 1, pageSize: 25 });
  });
});
