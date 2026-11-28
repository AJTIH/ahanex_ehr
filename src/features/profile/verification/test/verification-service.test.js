import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/completion/services/completionFieldService", () => ({ completionFieldService: { countedForCampus: vi.fn(), dueDays: vi.fn() } }));
vi.mock("@/features/profile/completion/repositories/completionQueryRepository", () => ({ listFacts: vi.fn() }));
vi.mock("@/features/profile/verification/repositories/verificationRepository", () => ({ listByCampus: vi.fn(), listForEmployee: vi.fn(), insert: vi.fn() }));
vi.mock("@/features/employee/rules/termRules", () => ({ campusToday: () => "2026-12-10" }));

const fields = await import("@/features/profile/completion/services/completionFieldService");
const facts = await import("@/features/profile/completion/repositories/completionQueryRepository");
const repo = await import("@/features/profile/verification/repositories/verificationRepository");
const { auditService } = await import("@/services/auditService");
const { verificationService } = await import("@/features/profile/verification/services/verificationService");

const L1 = [{ fieldCode: "DOB", label: "Date of birth", doctorOnly: false }];
const L2 = [...L1, { fieldCode: "GRADE", label: "Grade", doctorOnly: false }];
const FILLED = { employee_id: 5, person_id: 50, emp_id: 100, employee_no: "E100", full_name: "Anu", joined_on: "2026-11-24", entered_by: "HR", date_of_birth: "1990-01-01", grade_id: 3, is_doctor: 0 };
const EMPTY = { ...FILLED, date_of_birth: null, grade_id: null };

const staff = makeActor({ permissions: ["HR.VERIFY.ACCESS", "HR.VERIFY.VIEW", "HR.VERIFY_L1.EDIT"] });
const manager = makeActor({ permissions: ["HR.VERIFY.ACCESS", "HR.VERIFY.VIEW", "HR.VERIFY_L2.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  fields.completionFieldService.countedForCampus.mockImplementation(async (_campus, level) => (level === 1 ? L1 : L2));
  fields.completionFieldService.dueDays.mockResolvedValue({ level1: 7, level2: 30, fromDate: null });
  facts.listFacts.mockResolvedValue([FILLED]);
  repo.listByCampus.mockResolvedValue([]);
  repo.listForEmployee.mockResolvedValue([]);
  repo.insert.mockResolvedValue(9);
});

// These operations honour the data scope (a department-scoped user verifies only their own people), so they are not campus-wide cases.
describe("rights", () => {
  const nobody = makeActor({ permissions: [] });
  it("list needs HR.VERIFY.VIEW", async () => {
    await expect(verificationService.list(nobody)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(facts.listFacts).not.toHaveBeenCalled();
  });
  it("verify needs the right of its own level", async () => {
    await expect(verificationService.verify(nobody, { employeeId: 5, level: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(verificationService.verify(manager, { employeeId: 5, level: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insert).not.toHaveBeenCalled();
  });
});

describe("verificationService.list", () => {
  it("gives each employee both levels with percentage, due date, overdue and who verified", async () => {
    facts.listFacts.mockResolvedValue([EMPTY]);
    repo.listByCampus.mockResolvedValue([{ employee_id: 5, level_no: 1, verified_at: "2026-11-30", verified_by_name: "Hari" }]);
    const { rows } = await verificationService.list(staff);
    expect(rows[0].level1).toMatchObject({ percent: 0, verified: true, verifiedBy: "Hari", due: "2026-12-01", overdue: false });
    expect(rows[0].level2).toMatchObject({ percent: 0, verified: false, due: "2026-12-24", overdue: false, waitingForLevel1: false });
    expect(rows[0].level2.missing).toEqual(["Date of birth", "Grade"]);
  });

  it("flags an unverified level past its due day and a Level 2 that waits for Level 1", async () => {
    const { rows } = await verificationService.list(staff);
    expect(rows[0].level1).toMatchObject({ percent: 100, verified: false, overdue: true });
    expect(rows[0].level2.waitingForLevel1).toBe(true);
  });
});

describe("verificationService.list start date", () => {
  it("gives staff who joined before the start date no due date and never Overdue, and keeps it for newer staff", async () => {
    fields.completionFieldService.dueDays.mockResolvedValue({ level1: 7, level2: 30, fromDate: "2026-11-24" });
    facts.listFacts.mockResolvedValue([{ ...FILLED, employee_id: 1, joined_on: "2011-01-02" }, { ...FILLED, employee_id: 2, joined_on: "2026-11-24" }]);
    const { rows } = await verificationService.list(staff);
    expect(rows[0].level1).toMatchObject({ due: null, overdue: false });
    expect(rows[1].level1).toMatchObject({ due: "2026-12-01", overdue: true });
  });
});

describe("verificationService.verify", () => {
  it("verifies a complete profile at Level 1, once, and audits in the same transaction", async () => {
    await expect(verificationService.verify(staff, { employeeId: 5, level: 1 })).resolves.toEqual({ id: 9, level: 1 });
    expect(repo.insert).toHaveBeenCalledWith({ campusId: staff.activeCampusId, employeeId: 5, level: 1, percent: 100, verifiedBy: staff.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityType: "employee_profile_verifications", eventType: "CREATE" }), TX);
  });

  it("refuses an incomplete profile and says the percentage", async () => {
    facts.listFacts.mockResolvedValue([{ ...FILLED, date_of_birth: null }]);
    await expect(verificationService.verify(staff, { employeeId: 5, level: 1 })).rejects.toThrow(/not complete \(0%\)/);
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it("refuses Level 2 until Level 1 is verified, and when its own fields are not all filled", async () => {
    await expect(verificationService.verify(manager, { employeeId: 5, level: 2 })).rejects.toThrow(/Level 1 before Level 2/);
    repo.listForEmployee.mockResolvedValue([{ level_no: 1 }]);
    facts.listFacts.mockResolvedValue([{ ...FILLED, grade_id: null }]);
    await expect(verificationService.verify(manager, { employeeId: 5, level: 2 })).rejects.toThrow(/not complete \(50%\)/);
    facts.listFacts.mockResolvedValue([FILLED]);
    await expect(verificationService.verify(manager, { employeeId: 5, level: 2 })).resolves.toMatchObject({ level: 2 });
  });

  it("refuses a level that is already verified, an employee outside the scope, and a bad level", async () => {
    repo.listForEmployee.mockResolvedValue([{ level_no: 1 }]);
    await expect(verificationService.verify(staff, { employeeId: 5, level: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
    facts.listFacts.mockResolvedValue([]);
    await expect(verificationService.verify(staff, { employeeId: 5, level: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(verificationService.verify(staff, { employeeId: 5, level: 3 })).rejects.toBeTruthy();
  });

  it("a staff member without the Level 2 right cannot verify Level 2", async () => {
    await expect(verificationService.verify(staff, { employeeId: 5, level: 2 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("verificationService.pendingFor (the Profile verification pending chip)", () => {
  const term = (patch = {}) => ({ employee_id: 5, status: "ACTIVE", organization_id: 3, department_id: 30, ...patch });

  it("says Level 1 while nothing is verified, Level 2 once Level 1 is, and nothing when both are", async () => {
    repo.listForEmployee.mockResolvedValue([]);
    expect(await verificationService.pendingFor(staff, term())).toEqual({ level: 1 });
    repo.listForEmployee.mockResolvedValue([{ level_no: 1 }]);
    expect(await verificationService.pendingFor(staff, term())).toEqual({ level: 2 });
    repo.listForEmployee.mockResolvedValue([{ level_no: 1 }, { level_no: 2 }]);
    expect(await verificationService.pendingFor(staff, term())).toBeNull();
  });

  it("says Level 1 when only Level 2 exists, because Level 1 is still to be verified first", async () => {
    repo.listForEmployee.mockResolvedValue([{ level_no: 2 }]);
    expect(await verificationService.pendingFor(staff, term())).toEqual({ level: 1 });
  });

  it("says nothing for a term that is not the current one, and does not even read the verifications", async () => {
    expect(await verificationService.pendingFor(staff, term({ status: "CLOSED" }))).toBeNull();
    expect(repo.listForEmployee).not.toHaveBeenCalled();
  });

  it("needs the verification View right, in the employee's scope", async () => {
    await expect(verificationService.pendingFor(makeActor({ permissions: [] }), term())).rejects.toMatchObject({ code: "FORBIDDEN" });
    const scoped = makeActor({ scoped: { "HR.VERIFY.VIEW": { organizationIds: [9], departmentIds: [], self: false } } });
    await expect(verificationService.pendingFor(scoped, term())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.listForEmployee).not.toHaveBeenCalled();
  });
});
