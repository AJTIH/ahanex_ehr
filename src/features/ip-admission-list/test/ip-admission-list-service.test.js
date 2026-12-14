import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-inpatient/repositories/ipInpatientRepository", () => ({
  listInpatients: vi.fn(),
  getInpatient: vi.fn(),
  listWardRooms: vi.fn(),
  listDoctorsWithInpatients: vi.fn(),
}));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({ getAdmissionCard: vi.fn() }));

const repo = await import("@/features/ip-inpatient/repositories/ipInpatientRepository");
const serviceRepo = await import("@/features/ip-service/repositories/ipServiceRepository");
const { ipAdmissionListService } = await import("@/features/ip-admission-list/services/ipAdmissionListService");

const viewer = makeActor({ id: 61, permissions: ["IP.SERVICE.ACCESS", "IP.SERVICE.VIEW", "IP.ROOMRENT.ACCESS", "IP.ROOMRENT.VIEW", "IP.VISIT.ACCESS"] });
const patient = (extra = {}) => ({ admissionId: 70, ipNo: "IP000001", status: "ADMITTED", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listInpatients.mockResolvedValue({ rows: [], total: 0 });
  repo.listWardRooms.mockResolvedValue([]);
  repo.listDoctorsWithInpatients.mockResolvedValue([]);
  repo.getInpatient.mockResolvedValue(patient());
  serviceRepo.getAdmissionCard.mockResolvedValue({ ipNo: "IP000001" });
});

authorizationCases({ name: "ipAdmissionListService.list", right: "IP.SERVICE.VIEW", call: (a) => ipAdmissionListService.list(a, {}), untouched: () => expect(repo.listInpatients).not.toHaveBeenCalled() });
authorizationCases({ name: "ipAdmissionListService.patient", right: "IP.SERVICE.VIEW", call: (a) => ipAdmissionListService.patient(a, 70), untouched: () => expect(repo.getInpatient).not.toHaveBeenCalled() });

describe("list", () => {
  it("asks for this campus with the parsed filters and one page", async () => {
    await ipAdmissionListService.list(viewer, { roomId: "3", doctorId: "2", q: " asha ", page: "2" });
    expect(repo.listInpatients).toHaveBeenCalledWith(1, expect.objectContaining({ roomId: 3, doctorId: 2, q: "asha" }), { limit: 25, offset: 25 });
  });
});

describe("patient", () => {
  it("returns the card and only the items the user holds every right for", async () => {
    const result = await ipAdmissionListService.patient(viewer, "70");
    expect(result.tabs).toEqual(["service", "rent", "surgery"]);
    expect(result.card).toEqual({ ipNo: "IP000001" });
  });

  it("does not find a patient who is not admitted, is of another campus, or has a bad id", async () => {
    repo.getInpatient.mockResolvedValue(patient({ status: "DISCHARGED" }));
    await expect(ipAdmissionListService.patient(viewer, 70)).rejects.toMatchObject({ status: 404 });
    repo.getInpatient.mockResolvedValue(null);
    await expect(ipAdmissionListService.patient(viewer, 71)).rejects.toMatchObject({ status: 404 });
    await expect(ipAdmissionListService.patient(viewer, "abc")).rejects.toMatchObject({ status: 404 });
    expect(serviceRepo.getAdmissionCard).not.toHaveBeenCalled();
  });
});
