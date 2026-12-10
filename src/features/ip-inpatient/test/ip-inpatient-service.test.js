import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-inpatient/repositories/ipInpatientRepository", () => ({
  listInpatients: vi.fn(),
  getInpatient: vi.fn(),
  listActiveStations: vi.fn(),
  listDoctorsWithInpatients: vi.fn(),
}));

const repo = await import("@/features/ip-inpatient/repositories/ipInpatientRepository");
const { auditService } = await import("@/services/auditService");
const { ipInpatientService } = await import("@/features/ip-inpatient/services/ipInpatientService");

const viewer = makeActor({ id: 61, permissions: ["IP.INPATIENT.ACCESS", "IP.INPATIENT.VIEW", "IP.CHART.ACCESS"] });
const patient = (extra = {}) => ({ admissionId: 70, ipNo: "IP000001", status: "ADMITTED", patientName: "A", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listInpatients.mockResolvedValue({ rows: [], total: 0 });
  repo.listActiveStations.mockResolvedValue([{ id: 1, name: "Ward A" }]);
  repo.listDoctorsWithInpatients.mockResolvedValue([{ id: 2, name: "Dr X" }]);
  repo.getInpatient.mockResolvedValue(patient());
});

authorizationCases({ name: "ipInpatientService.list", right: "IP.INPATIENT.VIEW", call: (a) => ipInpatientService.list(a, {}), untouched: () => expect(repo.listInpatients).not.toHaveBeenCalled() });
authorizationCases({ name: "ipInpatientService.file", right: "IP.INPATIENT.VIEW", call: (a) => ipInpatientService.file(a, 70), untouched: () => expect(repo.getInpatient).not.toHaveBeenCalled() });

describe("list", () => {
  it("asks for this campus with the parsed filters and one page", async () => {
    await ipInpatientService.list(viewer, { stationId: "none", doctorId: "2", page: "2" });
    expect(repo.listInpatients).toHaveBeenCalledWith(1, expect.objectContaining({ stationId: "none", doctorId: 2, page: 2 }), { limit: 25, offset: 25 });
  });

  it("ignores a bad filter and returns the stations and doctors for the filter bar", async () => {
    const result = await ipInpatientService.list(viewer, { stationId: "abc", page: "-1" });
    expect(repo.listInpatients).toHaveBeenCalledWith(1, expect.objectContaining({ stationId: undefined, page: 1 }), { limit: 25, offset: 0 });
    expect(result.stations).toEqual([{ id: 1, name: "Ward A" }]);
    expect(result.doctors).toEqual([{ id: 2, name: "Dr X" }]);
  });
});

describe("file", () => {
  it("opens an admitted patient's file, shows only the links the user may use, and audits the open", async () => {
    const result = await ipInpatientService.file(viewer, "70");
    expect(repo.getInpatient).toHaveBeenCalledWith(1, 70);
    expect(result.rights).toMatchObject({ chart: true, medication: false, bill: false });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_PATIENT_FILE_OPENED", entityId: 70 }));
  });

  it("does not find a patient who is not admitted, is of another campus, or has a bad id — and writes no audit", async () => {
    repo.getInpatient.mockResolvedValue(patient({ status: "DISCHARGED" }));
    await expect(ipInpatientService.file(viewer, 70)).rejects.toMatchObject({ status: 404 });
    repo.getInpatient.mockResolvedValue(null);
    await expect(ipInpatientService.file(viewer, 71)).rejects.toMatchObject({ status: 404 });
    await expect(ipInpatientService.file(viewer, "abc")).rejects.toMatchObject({ status: 404 });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });
});
