import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { errors } from "@/lib/errors";

vi.mock("@/features/leave-balance/services/leaveLedgerService", () => ({ leaveLedgerService: { getEmployee: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({ getPersonFlags: vi.fn(), getPersonIsDoctor: vi.fn() }));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ findLatestEmployment: vi.fn(), getEmployment: vi.fn() }));
vi.mock("@/features/leave-type/repositories/leaveTypeRepository", () => ({ listActive: vi.fn() }));

const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const employmentRepository = await import("@/features/employee/repositories/employmentRepository");
const leaveTypeRepository = await import("@/features/leave-type/repositories/leaveTypeRepository");
const { leaveBalanceReadService } = await import("@/features/leave-balance/services/leaveBalanceReadService");

const actor = (patch = {}) => ({ ...makeActor({ id: 10 }), personId: 77, ...patch });

// What leaveLedgerService.getEmployee returns: CL (monthly quota), ML (per occasion), PL (no quota at all), MAT (female only, yearly).
const LEDGER = () => ({
  header: { employmentId: 41, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30, categoryId: 5 },
  allowed: [
    { leaveTypeId: 7, code: "CL", name: "Casual", creditMode: "MONTHLY", daysPerYear: "12", credited: "6.0", used: "2.5", balance: "3.5" },
    { leaveTypeId: 8, code: "ML", name: "Marriage", creditMode: "PER_OCCASION", daysPerYear: "5", credited: "0.0", used: "0.0", balance: "0.0" },
    { leaveTypeId: 9, code: "PL", name: "Paternity", creditMode: "NONE", daysPerYear: "0", credited: "0.0", used: "0.0", balance: "0.0" },
    { leaveTypeId: 10, code: "MAT", name: "Maternity", creditMode: "YEARLY", daysPerYear: "180", credited: "180.0", used: "0.0", balance: "180.0" },
  ],
  ledger: { items: [], total: 0, page: 1, pageSize: 1 },
});
const TYPES = [
  { id: 7, code: "CL", gender_restriction: "ANY" },
  { id: 8, code: "ML", gender_restriction: "ANY" },
  { id: 9, code: "PL", gender_restriction: "ANY" },
  { id: 10, code: "MAT", gender_restriction: "FEMALE" },
];
const codes = (result) => result.cards.map((card) => card.code);

beforeEach(() => {
  vi.resetAllMocks();
  employmentRepository.findLatestEmployment.mockResolvedValue({ id: 41, emp_id: 999, ended_on: null });
  employmentRepository.getEmployment.mockResolvedValue({ id: 41, person_id: 77 });
  leaveLedgerService.getEmployee.mockImplementation(async () => LEDGER());
  leaveTypeRepository.listActive.mockResolvedValue(TYPES);
  credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: true });
});

describe("leaveBalanceReadService.getMyBalances", () => {
  it("is null for a login not linked to a person, and reads nothing", async () => {
    expect(await leaveBalanceReadService.getMyBalances(actor({ personId: null }))).toBeNull();
    expect(employmentRepository.findLatestEmployment).not.toHaveBeenCalled();
    expect(leaveLedgerService.getEmployee).not.toHaveBeenCalled();
  });

  it("is null when the person has no employment, or the newest one has ended", async () => {
    employmentRepository.findLatestEmployment.mockResolvedValueOnce(null);
    expect(await leaveBalanceReadService.getMyBalances(actor())).toBeNull();
    employmentRepository.findLatestEmployment.mockResolvedValueOnce({ id: 41, ended_on: "2026-10-31" });
    expect(await leaveBalanceReadService.getMyBalances(actor())).toBeNull();
    expect(leaveLedgerService.getEmployee).not.toHaveBeenCalled();
  });

  it("asks the ledger service about the live employment (which authorizes: own record needs no right)", async () => {
    const me = actor();
    const result = await leaveBalanceReadService.getMyBalances(me);
    expect(employmentRepository.findLatestEmployment).toHaveBeenCalledWith(77);
    expect(leaveLedgerService.getEmployee).toHaveBeenCalledWith(me, 41, { pageSize: 1 });
    expect(result.employmentId).toBe(41);
    expect(result.empNo).toBe(1001);
  });

  it("shows a quota type with its figures: CL balance 3.5", async () => {
    const result = await leaveBalanceReadService.getMyBalances(actor());
    expect(result.cards.find((card) => card.code === "CL")).toEqual({ leaveTypeId: 7, code: "CL", name: "Casual", balance: "3.5", credited: "6.0", used: "2.5", quota: true, note: null });
  });

  it("shows a type without a quota as Allowed with a note and no number", async () => {
    const result = await leaveBalanceReadService.getMyBalances(actor());
    expect(result.cards.find((card) => card.code === "ML")).toEqual({ leaveTypeId: 8, code: "ML", name: "Marriage", balance: null, credited: null, used: null, quota: false, note: "Up to 5 days for each occasion" });
    expect(result.cards.find((card) => card.code === "PL")).toMatchObject({ quota: false, balance: null, note: "Allowed, no monthly credit" });
  });

  it("a category with no rules gives no cards", async () => {
    leaveLedgerService.getEmployee.mockResolvedValue({ ...LEDGER(), allowed: [] });
    const result = await leaveBalanceReadService.getMyBalances(actor());
    expect(result.cards).toEqual([]);
    expect(leaveTypeRepository.listActive).not.toHaveBeenCalled();
  });

  it("is null when the employment belongs to another campus (NOT_FOUND from the ledger service)", async () => {
    leaveLedgerService.getEmployee.mockRejectedValue(errors.notFound("Employee not found."));
    expect(await leaveBalanceReadService.getMyBalances(actor())).toBeNull();
  });

  it("lets any other error through for the page to log", async () => {
    leaveLedgerService.getEmployee.mockRejectedValue(new Error("db down"));
    await expect(leaveBalanceReadService.getMyBalances(actor())).rejects.toThrow("db down");
  });
});

describe("gender-restricted leave types", () => {
  it("keeps a FEMALE-only type for a female person", async () => {
    credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL", "MAT"]);
    expect(credit.getPersonFlags).toHaveBeenCalledWith(77);
  });

  it("drops it for a male person", async () => {
    credit.getPersonFlags.mockResolvedValue({ gender: "MALE", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL"]);
  });

  it("drops it when the gender is not recorded or is OTHER", async () => {
    credit.getPersonFlags.mockResolvedValue({ gender: null, isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).not.toContain("MAT");
    credit.getPersonFlags.mockResolvedValue({ gender: "OTHER", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).not.toContain("MAT");
  });

  it("drops a MALE-only type for a female person and keeps it for a male one", async () => {
    leaveTypeRepository.listActive.mockResolvedValue(TYPES.map((t) => (t.code === "PL" ? { ...t, gender_restriction: "MALE" } : t)));
    credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "MAT"]);
    credit.getPersonFlags.mockResolvedValue({ gender: "MALE", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL"]);
  });

  it("does not read the person's flags when no type is restricted", async () => {
    leaveTypeRepository.listActive.mockResolvedValue(TYPES.map((t) => ({ ...t, gender_restriction: "ANY" })));
    await leaveBalanceReadService.getMyBalances(actor());
    expect(credit.getPersonFlags).not.toHaveBeenCalled();
  });

  it("never returns the gender or the ESI flag", async () => {
    credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: true });
    const result = await leaveBalanceReadService.getMyBalances(actor());
    const text = JSON.stringify(result).toLowerCase();
    expect(text).not.toContain("gender");
    expect(text).not.toContain("esi");
    expect(text).not.toContain("female");
    expect(Object.keys(result).sort()).toEqual(["cards", "empNo", "employmentId"]);
    for (const card of result.cards) expect(Object.keys(card).sort()).toEqual(["balance", "code", "credited", "leaveTypeId", "name", "note", "quota", "used"]);
  });
});

describe("doctors-only leave types (Conference Leave)", () => {
  const withConference = () => {
    leaveLedgerService.getEmployee.mockImplementation(async () => {
      const ledger = LEDGER();
      ledger.allowed.push({ leaveTypeId: 11, code: "CONF", name: "Conference Leave", creditMode: "NONE", daysPerYear: "0", credited: "0.0", used: "0.0", balance: "0.0" });
      return ledger;
    });
    leaveTypeRepository.listActive.mockResolvedValue([...TYPES, { id: 11, code: "CONF", gender_restriction: "ANY", doctors_only: 1 }]);
  };

  it("hides a doctors-only type from a person not marked as a doctor", async () => {
    withConference();
    credit.getPersonIsDoctor.mockResolvedValue(false);
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL", "MAT"]);
    expect(credit.getPersonIsDoctor).toHaveBeenCalledWith(77);
  });

  it("shows it to a person marked as a doctor", async () => {
    withConference();
    credit.getPersonIsDoctor.mockResolvedValue(true);
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL", "MAT", "CONF"]);
  });

  it("applies the gender and the doctor rule together", async () => {
    withConference();
    credit.getPersonIsDoctor.mockResolvedValue(true);
    credit.getPersonFlags.mockResolvedValue({ gender: "MALE", isEsi: false });
    expect(codes(await leaveBalanceReadService.getMyBalances(actor()))).toEqual(["CL", "ML", "PL", "CONF"]);
  });

  it("does not look up the doctor flag when no allowed type is doctors-only", async () => {
    await leaveBalanceReadService.getMyBalances(actor());
    expect(credit.getPersonIsDoctor).not.toHaveBeenCalled();
  });
});

describe("leaveBalanceReadService.getForEmployee", () => {
  it("returns the same shape for an employment the ledger service lets the actor read", async () => {
    const hr = actor({ personId: 5 });
    const result = await leaveBalanceReadService.getForEmployee(hr, 41);
    expect(leaveLedgerService.getEmployee).toHaveBeenCalledWith(hr, 41, { pageSize: 1 });
    expect(employmentRepository.getEmployment).toHaveBeenCalledWith(41);
    expect(credit.getPersonFlags).toHaveBeenCalledWith(77); // the person of the EMPLOYMENT, not the viewer
    expect(result.employmentId).toBe(41);
    expect(codes(result)).toEqual(["CL", "ML", "PL", "MAT"]);
  });

  it("propagates FORBIDDEN, and reads nothing else", async () => {
    leaveLedgerService.getEmployee.mockRejectedValue(errors.forbidden());
    await expect(leaveBalanceReadService.getForEmployee(actor(), 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(employmentRepository.getEmployment).not.toHaveBeenCalled();
    expect(credit.getPersonFlags).not.toHaveBeenCalled();
  });

  it("propagates NOT_FOUND", async () => {
    leaveLedgerService.getEmployee.mockRejectedValue(errors.notFound("Employee not found."));
    await expect(leaveBalanceReadService.getForEmployee(actor(), 41)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("is null when the employment row is gone", async () => {
    employmentRepository.getEmployment.mockResolvedValue(null);
    expect(await leaveBalanceReadService.getForEmployee(actor(), 41)).toBeNull();
  });
});
