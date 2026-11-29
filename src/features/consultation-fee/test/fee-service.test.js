import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn(), listRows: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ getDoctor: vi.fn(), listDoctors: vi.fn() }));
vi.mock("@/features/consultation-fee/repositories/feeRepository", () => ({
  listFees: vi.fn(),
  listCandidates: vi.fn(),
  findSameScopeAndDate: vi.fn(),
  insertFee: vi.fn(),
}));

const masters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const doctors = await import("@/features/doctor/repositories/doctorRepository");
const repo = await import("@/features/consultation-fee/repositories/feeRepository");
const { auditService } = await import("@/services/auditService");
const { feeService } = await import("@/features/consultation-fee/services/feeService");
const { todayInClinic } = await import("@/features/consultation-fee/rules/fee-rules");

const admin = makeActor({ permissions: ["CLINIC.FEE.ACCESS", "CLINIC.FEE.VIEW", "CLINIC.FEE.ADD"] });
const today = todayInClinic();
const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const valid = { feeType: "CONSULTATION_NEW", doctorId: null, categoryId: null, amount: "300", effectiveFrom: today };
const fee = (id, patch = {}) => ({ id, feeType: "CONSULTATION_NEW", doctorId: null, doctorName: null, categoryId: null, categoryName: null, amount: "300.00", effectiveFrom: "2026-01-01", ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, isActive: true });
  masters.getRow.mockResolvedValue({ id: 3, campus_id: 1, is_active: 1 });
  doctors.listDoctors.mockResolvedValue([{ id: 4, fullName: "Dr. A. Kumar", isActive: true }]);
  masters.listRows.mockResolvedValue([{ id: 1, name: "General", is_active: 1 }, { id: 2, name: "Old", is_active: 0 }]);
  repo.findSameScopeAndDate.mockResolvedValue(null);
  repo.insertFee.mockResolvedValue(11);
  repo.listFees.mockResolvedValue([fee(1), fee(2, { effectiveFrom: future(30) })]);
});

authorizationCases({ name: "feeService.list", right: "CLINIC.FEE.VIEW", call: (a) => feeService.list(a), untouched: () => expect(repo.listFees).not.toHaveBeenCalled() });
authorizationCases({ name: "feeService.set", right: "CLINIC.FEE.ADD", call: (a) => feeService.set(a, valid), untouched: () => expect(repo.insertFee).not.toHaveBeenCalled() });
authorizationCases({ name: "feeService.formOptions", right: "CLINIC.FEE.ADD", call: (a) => feeService.formOptions(a), untouched: () => expect(doctors.listDoctors).not.toHaveBeenCalled() });

describe("feeService.list", () => {
  it("marks each row In force, Starts later or Replaced as of today", async () => {
    const result = await feeService.list(admin, { feeType: "CONSULTATION_NEW" });
    expect(repo.listFees).toHaveBeenCalledWith(1, { feeType: "CONSULTATION_NEW" });
    expect(result.items.map((f) => [f.id, f.state])).toEqual([[1, "CURRENT"], [2, "SCHEDULED"]]);
    expect(result.today).toBe(today);
  });

  it("shows every type for an unknown type instead of failing", async () => {
    await feeService.list(admin, { feeType: "NONSENSE" });
    expect(repo.listFees).toHaveBeenCalledWith(1, { feeType: null });
  });
});

describe("feeService.formOptions", () => {
  it("offers the active doctors and the patient categories that are in use, as plain id and name", async () => {
    expect(await feeService.formOptions(admin)).toEqual({ doctors: [{ id: 4, name: "Dr. A. Kumar" }], categories: [{ id: 1, name: "General" }] });
    expect(doctors.listDoctors).toHaveBeenCalledWith(1, { activeOnly: true });
  });
});

describe("feeService.set", () => {
  it("stores the amount with two decimals, as a new row, and audits it", async () => {
    expect(await feeService.set(admin, valid)).toEqual({ id: 11 });
    expect(repo.insertFee).toHaveBeenCalledWith(expect.objectContaining({ feeType: "CONSULTATION_NEW", doctorId: null, categoryId: null, amount: "300.00", effectiveFrom: today, campusId: 1, createdBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "FEE_SET", entityId: 11 }), TX);
  });

  it("does not allow a start date before today", async () => {
    await expect(feeService.set(admin, { ...valid, effectiveFrom: "2020-01-01" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "The fee cannot start before today." });
    expect(repo.insertFee).not.toHaveBeenCalled();
  });

  it("refuses a bad amount before touching the database", async () => {
    for (const amount of ["", "abc", "-1", "1.234"]) await expect(feeService.set(admin, { ...valid, amount })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.findSameScopeAndDate).not.toHaveBeenCalled();
  });

  it("keeps the registration fee free of a doctor", async () => {
    await expect(feeService.set(admin, { ...valid, feeType: "REGISTRATION", doctorId: 4 })).rejects.toMatchObject({ name: "ZodError" });
    await feeService.set(admin, { ...valid, feeType: "REGISTRATION" });
    expect(repo.insertFee).toHaveBeenCalledWith(expect.objectContaining({ feeType: "REGISTRATION", doctorId: null }), TX);
  });

  it("checks that the doctor and the category exist on this campus and are in use", async () => {
    doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 99, isActive: true });
    await expect(feeService.set(admin, { ...valid, doctorId: 4 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, isActive: false });
    await expect(feeService.set(admin, { ...valid, doctorId: 4 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    masters.getRow.mockResolvedValue({ id: 3, campus_id: 1, is_active: 0 });
    await expect(feeService.set(admin, { ...valid, categoryId: 3 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertFee).not.toHaveBeenCalled();
  });

  it("refuses a second fee for the same doctor, category and start date", async () => {
    repo.findSameScopeAndDate.mockResolvedValue(5);
    await expect(feeService.set(admin, valid)).rejects.toMatchObject({ status: 409 });
    expect(repo.insertFee).not.toHaveBeenCalled();
  });

  it("turns a duplicate-key error from a race into the same message", async () => {
    repo.insertFee.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(feeService.set(admin, valid)).rejects.toMatchObject({ status: 409 });
  });
});

describe("feeService.quote", () => {
  it("returns the amount that applies and which row it came from", async () => {
    repo.listCandidates.mockResolvedValue([fee(1), fee(2, { doctorId: 4, amount: "500.00" })]);
    expect(await feeService.quote(TX, { campusId: 1, feeType: "CONSULTATION_NEW", doctorId: 4, categoryId: 1, onDate: "2026-06-01" })).toEqual({ amount: "500.00", feeId: 2 });
    expect(repo.listCandidates).toHaveBeenCalledWith(1, { feeType: "CONSULTATION_NEW", doctorId: 4, categoryId: 1, onDate: "2026-06-01" }, TX);
  });

  it("refuses with a plain message when no fee is set, never charging 0 by accident", async () => {
    repo.listCandidates.mockResolvedValue([]);
    await expect(feeService.quote(TX, { campusId: 1, feeType: "CONSULTATION_NEW", doctorId: 4, categoryId: 1, onDate: "2026-06-01" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: expect.stringContaining("No consultation fee"),
    });
  });

  it("looks the registration fee up without a doctor", async () => {
    repo.listCandidates.mockResolvedValue([fee(7, { feeType: "REGISTRATION", amount: "100.00" })]);
    const quote = await feeService.quote(TX, { campusId: 1, feeType: "REGISTRATION", doctorId: 4, categoryId: 1, onDate: "2026-06-01" });
    expect(quote.amount).toBe("100.00");
    expect(repo.listCandidates).toHaveBeenCalledWith(1, expect.objectContaining({ feeType: "REGISTRATION", doctorId: null }), TX);
  });
});
