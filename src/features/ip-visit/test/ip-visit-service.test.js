import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/consultation-fee/repositories/feeRepository", () => ({ listFees: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ listDoctors: vi.fn() }));
vi.mock("@/features/procedure/repositories/procedureRepository", () => ({ listProcedures: vi.fn(), listCategories: vi.fn(), getCategory: vi.fn() }));
vi.mock("@/features/ip-service/repositories/ipServiceRepository", () => ({ findStandingByNumber: vi.fn(), getAdmissionForService: vi.fn(), getPatientForSlip: vi.fn(), getPatientCategory: vi.fn() }));
vi.mock("@/features/ip-visit/repositories/ipVisitRepository", () => ({ listVisitLines: vi.fn(), listActiveCategoryIds: vi.fn(), upsertCategory: vi.fn() }));

const fees = await import("@/features/consultation-fee/repositories/feeRepository");
const doctors = await import("@/features/doctor/repositories/doctorRepository");
const procedures = await import("@/features/procedure/repositories/procedureRepository");
const services = await import("@/features/ip-service/repositories/ipServiceRepository");
const repo = await import("@/features/ip-visit/repositories/ipVisitRepository");
const { auditService } = await import("@/services/auditService");
const { ipVisitService } = await import("@/features/ip-visit/services/ipVisitService");

const clerk = makeActor({ id: 90, permissions: ["IP.VISIT.VIEW", "IP.VISIT.ADD", "IP.VISITCAT.MANAGE"] });
const category = (extra = {}) => ({ id: 3, campusId: 1, code: "VIS", name: "IP visit fee", groupName: "Fees", isActive: true, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  services.findStandingByNumber.mockResolvedValue({ id: 70 });
  services.getAdmissionForService.mockResolvedValue({ id: 70, ipNo: "IP000001", admittedAt: "2020-01-01T00:00:00.000Z", consultantDoctorId: 7 });
  services.getPatientForSlip.mockResolvedValue({ ipNo: "IP000001" });
  services.getPatientCategory.mockResolvedValue(2);
  repo.listVisitLines.mockResolvedValue([]);
  repo.listActiveCategoryIds.mockResolvedValue([3]);
  procedures.listProcedures.mockResolvedValue([{ id: 4, categoryId: 3, name: "Ward round" }, { id: 5, categoryId: 9, name: "X-ray" }]);
  procedures.listCategories.mockResolvedValue([category(), category({ id: 9, name: "Radiology" }), category({ id: 10, isActive: false })]);
  procedures.getCategory.mockResolvedValue(category());
  doctors.listDoctors.mockResolvedValue([{ id: 7, fullName: "Dr. Rao" }]);
  fees.listFees.mockResolvedValue([{ id: 1, feeType: "CONSULTATION_REVISIT", doctorId: 7, categoryId: null, amount: "300.00", effectiveFrom: "2020-01-01" }]);
});

authorizationCases({ name: "ipVisitService.byNumber", right: "IP.VISIT.VIEW", call: (a) => ipVisitService.byNumber(a, "IP000001"), untouched: () => expect(repo.listVisitLines).not.toHaveBeenCalled() });
authorizationCases({ name: "ipVisitService.setCategory", right: "IP.VISITCAT.MANAGE", call: (a) => ipVisitService.setCategory(a, { categoryId: 3, isActive: true }), untouched: () => expect(repo.upsertCategory).not.toHaveBeenCalled() });

describe("byNumber", () => {
  it("finds nobody for a blank or unknown number", async () => {
    await expect(ipVisitService.byNumber(clerk, " ")).resolves.toEqual({ found: false });
    services.findStandingByNumber.mockResolvedValue(null);
    await expect(ipVisitService.byNumber(clerk, "IP9")).resolves.toEqual({ found: false });
    expect(auditService.recordSafe).not.toHaveBeenCalled();
  });

  it("offers only visit-category procedures, the master fee per doctor (null when none), and audits the read", async () => {
    const data = await ipVisitService.byNumber(clerk, "ip000001");
    expect(data.visitTypes.map((t) => t.id)).toEqual([4]);
    expect(data.fees).toEqual({ 7: { NEW: null, REVISIT: "300.00" } });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_VISITS_VIEWED", entityId: 70 }));
  });
});

describe("visit categories", () => {
  it("lists the categories in use with their mark", async () => {
    await expect(ipVisitService.categories(clerk)).resolves.toMatchObject([{ id: 3, isVisit: true }, { id: 9, isVisit: false }]);
  });

  it("saves a mark with its audit in one transaction, and refuses another campus's category", async () => {
    await ipVisitService.setCategory(clerk, { categoryId: 3, isActive: false });
    expect(repo.upsertCategory).toHaveBeenCalledWith({ campusId: 1, categoryId: 3, isActive: false, userId: 90 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_VISIT_CATEGORY_CHANGED" }), TX);
    procedures.getCategory.mockResolvedValue(category({ campusId: 2 }));
    await expect(ipVisitService.setCategory(clerk, { categoryId: 3, isActive: true })).rejects.toThrow("Category not found.");
  });
});
