import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/wage/repositories/wageRepository", () => ({
  getSubject: vi.fn(),
  lockTerm: vi.fn(),
  listLines: vi.fn(),
  getLine: vi.fn(),
  listLinesOfHead: vi.fn(),
  insertLine: vi.fn(),
  setEffectiveTo: vi.fn(),
  voidLine: vi.fn(),
  countLinesByEmployee: vi.fn(),
}));
vi.mock("@/features/employee/services/employeeService", () => ({ employeeService: { list: vi.fn() } }));
vi.mock("@/features/pay-head/services/payHeadService", () => ({ payHeadService: { listActive: vi.fn(), findActive: vi.fn() } }));
vi.mock("@/features/profile/services/statutoryService", () => ({ statutoryService: { get: vi.fn() } }));

const repo = await import("@/features/wage/repositories/wageRepository");
const { statutoryService } = await import("@/features/profile/services/statutoryService");
const { auditService } = await import("@/services/auditService");
const { employeeService } = await import("@/features/employee/services/employeeService");
const { payHeadService } = await import("@/features/pay-head/services/payHeadService");
const { wageService } = await import("@/features/wage/services/wageService");

const ORG = 3;
const DEPT = 30;
const subject = (patch = {}) => ({
  id: 41, campus_id: 1, person_id: 7, employee_no: 7007, full_name: "Asha Nair", status: "ACTIVE", term_start: "2026-01-05", term_end: null, left_on: null,
  previous_employee_id: null, organization_id: ORG, department_id: DEPT, ...patch,
});
const fields = {
  pf: { status: true, present: true, last4: "1234" },
  esi: { status: true, present: true, last4: "5678" },
  nps: { status: false, present: false, last4: null },
  lwf: { status: true, present: true, last4: null }, // a short number keeps no tail
};
const line = (patch = {}) => ({
  id: 1, employeeId: 41, payHeadId: 5, headName: "Basic + DA", kind: "EARNING", isCodeWage: true, amount: "1500.10", effectiveFrom: "2026-01-05", effectiveTo: null, voidedAt: null, ...patch,
});
const LINES = [
  line({ id: 1, amount: "1500.10" }),
  line({ id: 2, payHeadId: 6, headName: "HRA", isCodeWage: false, amount: "2000.20" }),
  line({ id: 3, payHeadId: 7, headName: "Hostel fee", kind: "DEDUCTION", isCodeWage: false, amount: "250.50" }),
];

const both = makeActor({ permissions: ["PAYROLL.VIEW", "PAYROLL.EDIT", "HR.EMPLOYEE.VIEW"], sensitiveAccess: true });
const noSwitch = makeActor({ permissions: ["PAYROLL.VIEW", "PAYROLL.EDIT", "HR.EMPLOYEE.VIEW"], sensitiveAccess: false });
const noRight = makeActor({ permissions: ["HR.EMPLOYEE.VIEW"], sensitiveAccess: true });
const scopedTo = (grant) => makeActor({ permissions: [], sensitiveAccess: true, scoped: { "PAYROLL.VIEW": grant, "PAYROLL.EDIT": grant } });

beforeEach(() => {
  vi.clearAllMocks();
  repo.getSubject.mockResolvedValue(subject());
  repo.listLines.mockResolvedValue(LINES);
  repo.countLinesByEmployee.mockResolvedValue(new Map([[41, 3]]));
  payHeadService.listActive.mockResolvedValue([{ id: 5, name: "Basic + DA", kind: "EARNING" }, { id: 7, name: "Hostel fee", kind: "DEDUCTION" }]);
  employeeService.list.mockResolvedValue({
    items: [
      { id: 41, employee_no: 7007, full_name: "Asha Nair", organization_id: ORG, department_id: DEPT },
      { id: 42, employee_no: 7008, full_name: "Bala", organization_id: ORG, department_id: 99 },
    ],
    total: 2, page: 1, pageSize: 12, filters: {}, sort: null,
  });
});

describe("wageService.list", () => {
  it("asks employeeService for the page, so the View right and the data scope apply", async () => {
    await wageService.list(both, { q: "asha" });
    expect(employeeService.list).toHaveBeenCalledWith(both, { q: "asha" });
  });

  it("gives the pay-line count to someone who holds both keys", async () => {
    const result = await wageService.list(both, {});
    expect(result.showCounts).toBe(true);
    expect(result.items.map((i) => i.lineCount)).toEqual([3, 0]);
    expect(repo.countLinesByEmployee).toHaveBeenCalledWith([41, 42]);
  });

  it("shows no count to anyone else: the switch off, or no PAYROLL.VIEW right", async () => {
    for (const actor of [noSwitch, noRight]) {
      repo.countLinesByEmployee.mockClear();
      const result = await wageService.list(actor, {});
      expect(result.showCounts).toBe(false);
      expect(result.items.every((i) => i.lineCount === null)).toBe(true);
      expect(repo.countLinesByEmployee).not.toHaveBeenCalled();
    }
  });

  it("hides the count of a row outside the PAYROLL.VIEW scope, and only that row", async () => {
    const result = await wageService.list(scopedTo({ departmentIds: [DEPT] }), {});
    expect(result.items.map((i) => i.lineCount)).toEqual([3, null]);
  });

  it("never carries an amount, a total or a percentage", async () => {
    const result = await wageService.list(both, {});
    expect(JSON.stringify(result)).not.toMatch(/amount|gross|1500|2000|percent/i);
  });
});

describe("wageService.get: statutory registrations (PF, ESI, NPS, LWF)", () => {
  const withProfileRights = makeActor({ permissions: ["PAYROLL.VIEW", "HR.PROFILE.VIEW", "HR.SENSITIVE.VIEW"], sensitiveAccess: true });

  it("reads them through the profile's statutory service and returns status and the last four only", async () => {
    statutoryService.get.mockResolvedValue({ restricted: false, updatedAt: null, fields });
    const result = await wageService.get(withProfileRights, 41);
    expect(statutoryService.get).toHaveBeenCalledWith(withProfileRights, 7); // the person of the term, not the employee id
    expect(result.statutory).toEqual({
      restricted: false,
      schemes: [
        { key: "pf", label: "Provident Fund (PF)", registered: true, hasNumber: true, last4: "1234" },
        { key: "esi", label: "ESI", registered: true, hasNumber: true, last4: "5678" },
        { key: "nps", label: "NPS", registered: false, hasNumber: false, last4: null },
        { key: "lwf", label: "Labour Welfare Fund (LWF)", registered: true, hasNumber: true, last4: null },
      ],
    });
  });

  it("is restricted, and the statutory service is not even called, without HR.PROFILE.VIEW or HR.SENSITIVE.VIEW", async () => {
    const noSensitive = makeActor({ permissions: ["PAYROLL.VIEW", "HR.PROFILE.VIEW"], sensitiveAccess: true });
    const noProfile = makeActor({ permissions: ["PAYROLL.VIEW", "HR.SENSITIVE.VIEW"], sensitiveAccess: true });
    for (const actor of [both, noSensitive, noProfile]) expect((await wageService.get(actor, 41)).statutory).toEqual({ restricted: true });
    expect(statutoryService.get).not.toHaveBeenCalled();
  });

  it("is restricted when the profile service says so (its own scope or switch), and when it refuses the person", async () => {
    statutoryService.get.mockResolvedValueOnce({ restricted: true });
    expect((await wageService.get(withProfileRights, 41)).statutory).toEqual({ restricted: true });
    statutoryService.get.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "FORBIDDEN" }));
    expect((await wageService.get(withProfileRights, 41)).statutory).toEqual({ restricted: true });
    statutoryService.get.mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "PERSON_NOT_FOUND" }));
    expect((await wageService.get(withProfileRights, 41)).statutory).toEqual({ restricted: true });
  });

  it("lets an unexpected failure of the profile service through, and never carries a whole number or an encrypted value", async () => {
    statutoryService.get.mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "PROFILE_CRYPTO" }));
    await expect(wageService.get(withProfileRights, 41)).rejects.toMatchObject({ code: "PROFILE_CRYPTO" });
    statutoryService.get.mockResolvedValue({ restricted: false, updatedAt: null, fields });
    const result = await wageService.get(withProfileRights, 41);
    expect(JSON.stringify(result.statutory)).not.toMatch(/_enc|v1:|KRKCH/);
  });

  it("still opens the wages when the numbers are restricted", async () => {
    const result = await wageService.get(both, 41);
    expect(result).toMatchObject({ restricted: false, grossAmount: "3500.30" });
  });
});

describe("wageService.get", () => {
  it("is restricted, and reads nothing and audits nothing, without the switch", async () => {
    await expect(wageService.get(noSwitch, 41)).resolves.toEqual({ restricted: true });
    expect(repo.listLines).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("is restricted without the PAYROLL.VIEW right", async () => {
    await expect(wageService.get(noRight, 41)).resolves.toEqual({ restricted: true });
    expect(repo.listLines).not.toHaveBeenCalled();
  });

  it("returns the lines, Gross and total recoveries cent-exact with both keys", async () => {
    const result = await wageService.get(both, 41);
    expect(result).toMatchObject({ restricted: false, readOnly: false, canEdit: true, grossAmount: "3500.30", recoveriesAmount: "250.50", netAmount: "3249.80" });
    expect(result.employee).toEqual({ id: 41, employeeNo: 7007, fullName: "Asha Nair", status: "ACTIVE", termStart: "2026-01-05", termEnd: null, leftOn: null });
    expect(result.current.map((l) => l.id).sort()).toEqual([1, 2, 3]);
    expect(result.wagesShare).toEqual({ percent: 42.9, belowHalf: true }); // 1500.10 of 3500.30
    expect(result.heads).toEqual([{ id: 5, name: "Basic + DA", kind: "EARNING" }, { id: 7, name: "Hostel fee", kind: "DEDUCTION" }]);
  });

  it("writes exactly one SENSITIVE_READ audit row in the same transaction, naming no amount", async () => {
    await wageService.get(both, 41);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SENSITIVE_READ", entityType: "employee_pay_lines", entityId: 41, summary: "Viewed sensitive data (salary)" }), TX);
    expect(repo.listLines).toHaveBeenCalledWith(41, TX);
    expect(JSON.stringify(auditService.record.mock.calls)).not.toMatch(/1500|2000|250\.50|3500/);
  });

  it("marks which lines may be changed or ended (the open ones) and which may be voided (the latest of each head)", async () => {
    repo.listLines.mockResolvedValue([
      line({ id: 1, effectiveFrom: "2026-01-05", effectiveTo: "2026-02-28" }),
      line({ id: 2, effectiveFrom: "2026-03-01", effectiveTo: null }),
      line({ id: 3, payHeadId: 7, headName: "Hostel fee", kind: "DEDUCTION", isCodeWage: false, amount: "250.50", effectiveFrom: "2026-01-05", effectiveTo: "2026-03-31" }),
    ]);
    const result = await wageService.get(both, 41);
    expect(result.current.map((l) => [l.id, l.canChange, l.canVoid])).toEqual([[2, true, true]]);
    expect(result.history.map((l) => [l.id, l.canChange, l.canVoid]).sort()).toEqual([[1, false, false], [3, false, true]]);
  });

  it("offers Copy from previous term only to an editor on a current term that follows another term and has no line yet", async () => {
    repo.listLines.mockResolvedValue([]);
    repo.getSubject.mockResolvedValue(subject({ previous_employee_id: 30 }));
    await expect(wageService.get(both, 41)).resolves.toMatchObject({ canCopy: true });
    repo.getSubject.mockResolvedValue(subject({ previous_employee_id: null }));
    await expect(wageService.get(both, 41)).resolves.toMatchObject({ canCopy: false });
    repo.getSubject.mockResolvedValue(subject({ previous_employee_id: 30 }));
    repo.listLines.mockResolvedValue([line()]);
    await expect(wageService.get(both, 41)).resolves.toMatchObject({ canCopy: false });
    repo.listLines.mockResolvedValue([]);
    await expect(wageService.get(makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true }), 41)).resolves.toMatchObject({ canCopy: false });
  });

  it("offers no heads and no editing to someone who may read but not edit", async () => {
    const readerOnly = makeActor({ permissions: ["PAYROLL.VIEW"], sensitiveAccess: true });
    const result = await wageService.get(readerOnly, 41);
    expect(result).toMatchObject({ restricted: false, canEdit: false, heads: [] });
    expect(payHeadService.listActive).not.toHaveBeenCalled();
  });

  it("opens an employee who has left read-only: the open line is history, nothing is current, there is no Gross", async () => {
    repo.getSubject.mockResolvedValue(subject({ status: "LEFT", left_on: "2026-05-31" }));
    const result = await wageService.get(both, 41);
    expect(result).toMatchObject({ readOnly: true, canEdit: false, grossAmount: "0.00", recoveriesAmount: "0.00", netAmount: "0.00", wagesShare: null, heads: [] });
    expect(result.current).toEqual([]);
    expect(result.history).toHaveLength(3);
  });

  it("an employee with no lines has Gross 0.00 and no 50% indicator", async () => {
    repo.listLines.mockResolvedValue([]);
    const result = await wageService.get(both, 41);
    expect(result).toMatchObject({ grossAmount: "0.00", recoveriesAmount: "0.00", netAmount: "0.00", wagesShare: null });
  });

  it("the net salary is gross minus recoveries, and goes negative (with its sign) when the recoveries are larger", async () => {
    repo.listLines.mockResolvedValue([line({ id: 1, amount: "1000.00" }), line({ id: 3, payHeadId: 7, headName: "Hostel fee", kind: "DEDUCTION", isCodeWage: false, amount: "1250.75" })]);
    const result = await wageService.get(both, 41);
    expect(result).toMatchObject({ grossAmount: "1000.00", recoveriesAmount: "1250.75", netAmount: "-250.75" });
  });

  it("with only deductions in force there is no gross and the net is the negative of the recoveries", async () => {
    repo.listLines.mockResolvedValue([line({ id: 3, payHeadId: 7, headName: "Hostel fee", kind: "DEDUCTION", isCodeWage: false, amount: "250.50" })]);
    await expect(wageService.get(both, 41)).resolves.toMatchObject({ grossAmount: "0.00", netAmount: "-250.50", wagesShare: null });
  });

  it("is EMPLOYEE_NOT_FOUND (404) for a missing employee, one of another campus and a bad id", async () => {
    repo.getSubject.mockResolvedValueOnce(null);
    await expect(wageService.get(both, 99)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND", status: 404 });
    repo.getSubject.mockResolvedValueOnce(subject({ campus_id: 2 }));
    await expect(wageService.get(both, 41)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    await expect(wageService.get(both, "abc")).rejects.toBeTruthy();
    expect(repo.listLines).not.toHaveBeenCalled();
  });

  it("is FORBIDDEN, with one PERMISSION_DENIED audit row, for an employee outside the right's scope", async () => {
    await expect(wageService.get(scopedTo({ departmentIds: [99] }), 41)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PERMISSION_DENIED", entityType: "employee_pay_lines", entityId: 41 }));
    expect(repo.listLines).not.toHaveBeenCalled();
    const audited = JSON.stringify(auditService.recordSafe.mock.calls);
    expect(audited).not.toMatch(/\d{4}\.\d{2}/); // no amount
  });

  it("is allowed for a user whose scope covers the employee's department or organization", async () => {
    await expect(wageService.get(scopedTo({ departmentIds: [DEPT] }), 41)).resolves.toMatchObject({ restricted: false });
    await expect(wageService.get(scopedTo({ organizationIds: [ORG] }), 41)).resolves.toMatchObject({ restricted: false });
  });
});
