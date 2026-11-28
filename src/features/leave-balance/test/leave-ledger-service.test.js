import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { scopeAllows } from "@/lib/auth/scope";
import { planPosting } from "@/features/leave-balance/rules/accrual";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({
  insertEntry: vi.fn(),
  insertEntryIgnoreDuplicate: vi.fn(),
  listForEmployment: vi.fn(),
  countForEmployment: vi.fn(),
  sumsByType: vi.fn(),
  listAllForEmployment: vi.fn(),
  listForApplication: vi.fn(),
}));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({
  lockEmployment: vi.fn(),
  listEmploymentsForRun: vi.fn(),
  listTerms: vi.fn(),
  loadRules: vi.fn(),
  getPersonFlags: vi.fn(),
  listCategoryChangeEmployments: vi.fn(),
}));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ getEmployment: vi.fn() }));
vi.mock("@/features/leave-type/repositories/leaveTypeRepository", () => ({ listActive: vi.fn() }));

const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const employmentRepository = await import("@/features/employee/repositories/employmentRepository");
const leaveTypeRepository = await import("@/features/leave-type/repositories/leaveTypeRepository");
const { leaveCreditPolicyService } = await import("@/features/leave-balance/services/leaveCreditPolicyService");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");

// The story: Anu joined on 2026-03-01 in category 5 (casual leave 7: 12 days a year, monthly, no cap, lapses); she moved to
// category 6 on 2027-09-01 (casual leave 7: 12 a year, capped at 5 days). Policy: accrual from 2027-01-01, common year end 31
// December, RESTART, HR_DECIDES. Her 2027 credits (8 x 1 day, Jan..Aug) are posted, so on 2028-03-01 the old cycle
// 2027-01-01..2027-08-31 holds 8.0 days awaiting HR.
const POLICY = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
const EMPLOYMENT = { id: 41, campus_id: 1, person_id: 77, started_on: "2026-03-01", ended_on: null };
const TERMS = [
  { startOn: "2026-03-01", categoryId: 5 },
  { startOn: "2027-09-01", categoryId: 6 },
];
const HEADS = [
  { employmentId: 41, personId: 77, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30 },
  { employmentId: 42, personId: 78, empNo: 1002, fullName: "Ravi Kumar", organizationId: 3, departmentId: 31 },
  { employmentId: 43, personId: 79, empNo: 2001, fullName: "Meena Das", organizationId: 9, departmentId: 90 },
];
const rule = (patch = {}) => ({ daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, ...patch });
const RULES = () => ({
  leaveTypes: new Map([
    [7, { code: "CL", isActive: true, yearBasis: "COMMON_DATE", genderRestriction: "ANY", doctorsOnly: false }],
    [8, { code: "ML", isActive: true, yearBasis: "COMMON_DATE", genderRestriction: "ANY", doctorsOnly: false }],
    [9, { code: "OLD", isActive: false, yearBasis: "COMMON_DATE", genderRestriction: "ANY", doctorsOnly: false }],
  ]),
  rules: new Map([
    [5, new Map([[7, rule()], [8, rule({ creditMode: "NONE", daysPerYear: 0, lapsesAtYearEnd: false })]])],
    [6, new Map([[7, rule({ maxBalance: 5 })], [9, rule()]])],
  ]),
});
const credits = (count) =>
  Array.from({ length: count }, (_, i) => ({
    leaveTypeId: 7,
    entryKind: "CREDIT",
    creditKey: `M:2027-01-01:${i + 1}`,
    days: 10,
    effectiveOn: `2027-0${i + 1}-01`,
    cycleStart: "2027-01-01",
  }));
const SCENARIO_LEDGER = credits(8);

const ADJUSTER = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.ADJUST"] });
const VIEWER = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW"] });
const OPENING = { leaveTypeId: "7", days: "2.5", effectiveOn: "2026-12-31", note: "  Legacy balance  " };
const ADJUST = { leaveTypeId: 7, days: "-1.5", effectiveOn: "2027-10-15", note: "Correction of a wrong credit" };
const CARRY = { leaveTypeId: 7, cycleStart: "2027-01-01", days: "3", note: "Moved to permanent" };
const LAPSE = { leaveTypeId: 7, cycleStart: "2027-01-01", note: "Not carried" };

// Every key of a returned object, at any depth.
function keysOf(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      keysOf(v, out);
    }
  }
  return out;
}
const expectNoEmpIdOrEsi = (value) => {
  const keys = keysOf(value);
  expect(keys.filter((k) => /^emp_?id$/i.test(k))).toEqual([]);
  // "esi" as a word part (esi, esiStatus, esi_status, isEsi), not the letters inside "pageSize".
  expect(keys.filter((k) => /(^|_)esi($|_)|(^|[a-z])Esi($|[A-Z_])|^esi/.test(k))).toEqual([]);
};
const dup = () => Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2028-03-01T06:00:00Z")); // 11:30 on 2028-03-01 in Asia/Kolkata
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  vi.clearAllMocks();
  leaveCreditPolicyService.getPolicy.mockResolvedValue(POLICY);
  credit.lockEmployment.mockResolvedValue(EMPLOYMENT);
  credit.listTerms.mockResolvedValue(TERMS);
  credit.loadRules.mockImplementation(async () => RULES());
  credit.listEmploymentsForRun.mockImplementation(async (campusId, { scope, filters = {}, limit }) =>
    HEADS.filter((h) => filters.employmentId == null || h.employmentId === filters.employmentId)
      .filter((h) => scopeAllows(scope, { organizationId: h.organizationId, departmentId: h.departmentId }))
      .slice(0, limit),
  );
  credit.listCategoryChangeEmployments.mockResolvedValue([41]);
  credit.getPersonFlags.mockResolvedValue({ gender: null, isEsi: false });
  employmentRepository.getEmployment.mockImplementation(async (id) => ({ ...EMPLOYMENT, id, emp_id: 555 }));
  leaveTypeRepository.listActive.mockResolvedValue([
    { id: 7, code: "CL", name: "Casual leave", is_active: 1 },
    { id: 8, code: "ML", name: "Medical leave", is_active: 1 },
  ]);
  ledger.listAllForEmployment.mockResolvedValue(SCENARIO_LEDGER);
  ledger.listForEmployment.mockResolvedValue([]);
  ledger.countForEmployment.mockResolvedValue(0);
  ledger.sumsByType.mockResolvedValue(new Map());
  ledger.insertEntry.mockResolvedValue(901);
});

// ---- Authorization ----

const writesUntouched = () => {
  expect(withTransaction).not.toHaveBeenCalled();
  expect(credit.lockEmployment).not.toHaveBeenCalled();
  expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
  expect(ledger.insertEntry).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({ name: "leaveLedgerService.openingBalance", right: "HR.LEAVE.ADJUST", call: (a) => leaveLedgerService.openingBalance(a, 41, OPENING), untouched: writesUntouched });
authorizationCases({ name: "leaveLedgerService.adjust", right: "HR.LEAVE.ADJUST", call: (a) => leaveLedgerService.adjust(a, 41, ADJUST), untouched: writesUntouched });
authorizationCases({ name: "leaveLedgerService.carryForward", right: "HR.LEAVE.ADJUST", call: (a) => leaveLedgerService.carryForward(a, 41, CARRY), untouched: writesUntouched });
authorizationCases({ name: "leaveLedgerService.lapseAwaiting", right: "HR.LEAVE.ADJUST", call: (a) => leaveLedgerService.lapseAwaiting(a, 41, LAPSE), untouched: writesUntouched });
authorizationCases({
  name: "leaveLedgerService.listAwaiting",
  right: "HR.LEAVE.ADJUST",
  call: (a) => leaveLedgerService.listAwaiting(a, {}),
  untouched: () => {
    expect(credit.listCategoryChangeEmployments).not.toHaveBeenCalled();
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
  },
});
authorizationCases({
  name: "leaveLedgerService.getEmployee (employment 41 in organization 3, department 30)",
  right: "HR.LEAVE.VIEW",
  call: (a) => leaveLedgerService.getEmployee(a, 41),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
  untouched: () => {
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
    expect(ledger.listForEmployment).not.toHaveBeenCalled();
  },
});
authorizationCases({
  name: "leaveLedgerService.listBalances",
  right: "HR.LEAVE.VIEW",
  call: (a) => leaveLedgerService.listBalances(a, {}),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { departmentIds: [999] } },
  outsideSeesNothing: (result) => expect(result.items).toEqual([]),
  untouched: () => expect(credit.listEmploymentsForRun).not.toHaveBeenCalled(),
});

describe("writes need HR.LEAVE.ADJUST campus-wide", () => {
  it("refuses a user holding HR.LEAVE.ADJUST only for a department (FORBIDDEN), before reading anything", async () => {
    const scoped = makeActor({ permissions: ["HR.LEAVE.VIEW"], scoped: { "HR.LEAVE.ADJUST": { departmentIds: [30] } } });
    await expect(leaveLedgerService.adjust(scoped, 41, ADJUST)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveLedgerService.openingBalance(scoped, 41, OPENING)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveLedgerService.carryForward(scoped, 41, CARRY)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveLedgerService.lapseAwaiting(scoped, 41, LAPSE)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveLedgerService.listAwaiting(scoped, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    writesUntouched();
  });

  it("refuses a user holding only HR.LEAVE.VIEW", async () => {
    await expect(leaveLedgerService.adjust(VIEWER, 41, ADJUST)).rejects.toMatchObject({ code: "FORBIDDEN" });
    writesUntouched();
  });
});

// ---- Reads ----

describe("leaveLedgerService.getEmployee", () => {
  const own = (personId) => ({ ...makeActor({ permissions: [] }), personId });

  it("lets an employee read their own record without any HR.LEAVE right", async () => {
    const result = await leaveLedgerService.getEmployee(own(77), 41);
    expect(result.header).toMatchObject({ employmentId: 41, empNo: 1001, fullName: "Anu Thomas" });
    expect(ledger.listAllForEmployment).toHaveBeenCalledWith(41);
  });

  it("refuses another person's record to a user without HR.LEAVE.VIEW (FORBIDDEN), before any ledger read", async () => {
    await expect(leaveLedgerService.getEmployee(own(88), 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
    expect(ledger.listForEmployment).not.toHaveBeenCalled();
    expect(ledger.countForEmployment).not.toHaveBeenCalled();
  });

  it("refuses a user with no right and no person link before reading the employment", async () => {
    await expect(leaveLedgerService.getEmployee(makeActor({ permissions: ["DASHBOARD.VIEW"] }), 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(credit.listEmploymentsForRun).not.toHaveBeenCalled();
  });

  it("refuses a department-scoped viewer whose department is not the employee's", async () => {
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.VIEW": { departmentIds: [31] } } });
    await expect(leaveLedgerService.getEmployee(actor, 41)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
  });

  it("allows a department-scoped viewer of the employee's current department", async () => {
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.VIEW": { departmentIds: [30] } } });
    await expect(leaveLedgerService.getEmployee(actor, 41)).resolves.toMatchObject({ header: { employmentId: 41 } });
  });

  it("is NOT_FOUND for an employment outside the campus (for a campus-wide viewer)", async () => {
    await expect(leaveLedgerService.getEmployee(VIEWER, 999)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
  });

  it("lists the leave types the CURRENT category allows, with credited, used and balance as one-decimal text", async () => {
    ledger.listAllForEmployment.mockResolvedValue([
      { leaveTypeId: 7, entryKind: "OPENING", creditKey: "OPENING", days: 25, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" },
      { leaveTypeId: 7, entryKind: "CREDIT", creditKey: "M:2027-09-01:1", days: 10, effectiveOn: "2027-09-01", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "ADJUSTMENT", creditKey: null, days: -5, effectiveOn: "2027-09-10", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "ADJUSTMENT", creditKey: null, days: 3, effectiveOn: "2027-09-11", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "LAPSE", creditKey: "L:2027-01-01", days: -4, effectiveOn: "2027-08-31", cycleStart: "2027-01-01" },
      { leaveTypeId: 7, entryKind: "DEBIT", creditKey: null, days: -6, effectiveOn: "2027-10-01", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "REVERSAL", creditKey: null, days: 2, effectiveOn: "2027-10-02", cycleStart: "2027-09-01" },
      { leaveTypeId: 8, entryKind: "ADJUSTMENT", creditKey: null, days: 10, effectiveOn: "2027-01-02", cycleStart: null },
    ]);
    const result = await leaveLedgerService.getEmployee(VIEWER, 41);
    // Type 8 is allowed only for category 5 (her old one); type 9 is inactive.
    expect(result.allowed).toEqual([
      { leaveTypeId: 7, code: "CL", name: "Casual leave", creditMode: "MONTHLY", daysPerYear: "12", credited: "3.8", used: "0.4", balance: "2.5" },
    ]);
    expect(result.header).toEqual({ employmentId: 41, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30, categoryId: 6 });
  });

  it("does not count carried-forward days as credited: 10 credited, 3 carried, 7 lapsed is credited 10.0, balance 3.0", async () => {
    ledger.listAllForEmployment.mockResolvedValue([
      ...credits(8).map((row) => ({ ...row, days: 10 })),
      { leaveTypeId: 7, entryKind: "CREDIT", creditKey: "M:2027-09-01:1", days: 20, effectiveOn: "2027-09-01", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "CARRY_FORWARD", creditKey: "C:out:2027-01-01", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-01-01" },
      { leaveTypeId: 7, entryKind: "CARRY_FORWARD", creditKey: "C:in:2027-01-01", days: 30, effectiveOn: "2027-09-01", cycleStart: "2027-09-01" },
      { leaveTypeId: 7, entryKind: "LAPSE", creditKey: "L:2027-01-01", days: -70, effectiveOn: "2027-08-31", cycleStart: "2027-01-01" },
    ]);
    // credited = 8 x 1.0 + 2.0 = 10.0 (the C:in +3.0 is a transfer); balance = 10.0 - 3.0 + 3.0 - 7.0 = 3.0; nothing used.
    const result = await leaveLedgerService.getEmployee(VIEWER, 41);
    expect(result.allowed).toEqual([{ leaveTypeId: 7, code: "CL", name: "Casual leave", creditMode: "MONTHLY", daysPerYear: "12", credited: "10.0", used: "0.0", balance: "3.0" }]);
  });

  it("returns one page of the ledger (page size clamped to 1..100), newest first as the repository gives it", async () => {
    ledger.listForEmployment.mockResolvedValue([
      { id: 900, campusId: 1, employmentId: 41, leaveTypeId: 7, cycleStart: "2027-01-01", entryKind: "OPENING", days: 25, effectiveOn: "2026-12-31", creditKey: "OPENING", reversesEntryId: null, leaveApplicationId: null, note: "Legacy balance", createdAt: "2027-01-02T04:00:00.000Z", createdBy: 10 },
    ]);
    ledger.countForEmployment.mockResolvedValue(61);
    const result = await leaveLedgerService.getEmployee(VIEWER, 41, { page: 2, pageSize: 500 });
    expect(ledger.listForEmployment).toHaveBeenCalledWith(41, { leaveTypeId: null, limit: 100, offset: 100 });
    expect(result.ledger).toEqual({
      items: [{ id: 900, leaveTypeId: 7, code: "CL", entryKind: "OPENING", days: "2.5", effectiveOn: "2026-12-31", cycleStart: "2027-01-01", note: "Legacy balance", createdAt: "2027-01-02T04:00:00.000Z" }],
      total: 61,
      page: 2,
      pageSize: 100,
    });
  });

  it("never returns the Emp ID or anything about ESI", async () => {
    const result = await leaveLedgerService.getEmployee(VIEWER, 41);
    expectNoEmpIdOrEsi(result);
    expect(credit.getPersonFlags).not.toHaveBeenCalled();
  });
});

describe("leaveLedgerService.listBalances", () => {
  it("passes the actor's scope and the filters to SQL and sums only the page's employments", async () => {
    ledger.sumsByType.mockResolvedValue(new Map([["41:7", 35], ["41:8", -10], ["42:7", 0]]));
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.VIEW": { organizationIds: [3] } } });
    const result = await leaveLedgerService.listBalances(actor, { organizationId: "3", categoryId: "6", pageSize: 1, page: 1 });
    const [campusId, options] = credit.listEmploymentsForRun.mock.calls[0];
    expect(campusId).toBe(1);
    expect(options.scope).toMatchObject({ all: false, organizationIds: [3] });
    expect(options.filters).toEqual({ accrualStartDate: "2027-01-01", organizationId: 3, departmentId: null, employmentCategoryId: 6 });
    expect(ledger.sumsByType).toHaveBeenCalledWith([41]);
    expect(result).toEqual({
      items: [{ employmentId: 41, empNo: 1001, fullName: "Anu Thomas", balances: [{ leaveTypeId: 7, code: "CL", balance: "3.5" }, { leaveTypeId: 8, code: "ML", balance: "-1.0" }] }],
      total: 2,
      page: 1,
      pageSize: 1,
    });
    expectNoEmpIdOrEsi(result);
  });

  it("searches by Emp No or name and clamps the page size", async () => {
    const byName = await leaveLedgerService.listBalances(VIEWER, { search: "ravi", pageSize: 0 });
    expect(byName.items.map((i) => i.employmentId)).toEqual([42]);
    expect(byName.pageSize).toBe(25);
    const byNo = await leaveLedgerService.listBalances(VIEWER, { search: "200", pageSize: 1000 });
    expect(byNo.items.map((i) => i.employmentId)).toEqual([43]);
    expect(byNo.pageSize).toBe(100);
  });
});

// ---- Opening balance and adjustment ----

describe("leaveLedgerService.openingBalance", () => {
  it("writes one OPENING row in the cycle containing the accrual start, with one audit event that holds no note text", async () => {
    await leaveLedgerService.openingBalance(ADJUSTER, 41, OPENING);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(credit.lockEmployment).toHaveBeenCalledWith(41, TX);
    expect(ledger.insertEntry).toHaveBeenCalledTimes(1);
    expect(ledger.insertEntry).toHaveBeenCalledWith(
      { campusId: 1, employmentId: 41, leaveTypeId: 7, cycleStart: "2027-01-01", entryKind: "OPENING", days: 25, effectiveOn: "2026-12-31", creditKey: "OPENING", note: "Legacy balance", createdBy: 10 },
      TX,
    );
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const [event, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(event).toMatchObject({
      actorUserId: 10,
      campusId: 1,
      ipAddress: "10.0.0.2",
      entityType: "leave_balance_entries",
      entityId: 901,
      eventType: "LEAVE_BALANCE_ADJUSTED",
      newValues: { employmentId: 41, leaveTypeId: 7, kind: "OPENING", days: "2.5", effectiveOn: "2026-12-31", cycleStart: "2027-01-01", notePresent: true },
    });
    expect(JSON.stringify(event)).not.toContain("Legacy balance");
    expectNoEmpIdOrEsi(event);
  });

  it("refuses a second opening balance for the same employment and leave type with a clear message", async () => {
    ledger.listAllForEmployment.mockResolvedValue([
      ...SCENARIO_LEDGER,
      { leaveTypeId: 7, entryKind: "OPENING", creditKey: "OPENING", days: 25, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" },
    ]);
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, OPENING)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/already recorded/) });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("turns the unique-key error of a concurrent second opening into the same clear message", async () => {
    ledger.insertEntry.mockRejectedValue(dup());
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, OPENING)).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/already recorded/) });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("allows an opening balance of another leave type", async () => {
    ledger.listAllForEmployment.mockResolvedValue([{ leaveTypeId: 8, entryKind: "OPENING", creditKey: "OPENING", days: 25, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" }]);
    await leaveLedgerService.openingBalance(ADJUSTER, 41, OPENING);
    expect(ledger.insertEntry).toHaveBeenCalledTimes(1);
  });

  it("refuses zero or negative days, and a missing note, before opening a transaction", async () => {
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, { ...OPENING, days: "-2" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, { ...OPENING, days: "0" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, { ...OPENING, note: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("refuses a leave type of another campus", async () => {
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, { ...OPENING, leaveTypeId: 99 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("is NOT_FOUND for an employment of another campus", async () => {
    credit.lockEmployment.mockResolvedValue({ ...EMPLOYMENT, campus_id: 2 });
    await expect(leaveLedgerService.openingBalance(ADJUSTER, 41, OPENING)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });
});

describe("leaveLedgerService.adjust", () => {
  it("refuses an adjustment without a note (validation error) and writes nothing", async () => {
    await expect(leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, note: undefined })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, note: "   " })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, note: "ab" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, note: "x".repeat(201) })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses 0 days, more than one decimal, more than 999.9 and a float with noise", async () => {
    for (const days of ["0", "1.25", "1000", "-1000", 0.1 + 0.2, "abc", ""]) {
      await expect(leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, days })).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("writes a signed ADJUSTMENT row with no credit key in the cycle of its date, and audits it", async () => {
    await leaveLedgerService.adjust(ADJUSTER, 41, ADJUST);
    expect(ledger.insertEntry).toHaveBeenCalledWith(
      { campusId: 1, employmentId: 41, leaveTypeId: 7, cycleStart: "2027-09-01", entryKind: "ADJUSTMENT", days: -15, effectiveOn: "2027-10-15", creditKey: null, note: "Correction of a wrong credit", createdBy: 10 },
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LEAVE_BALANCE_ADJUSTED", newValues: expect.objectContaining({ kind: "ADJUSTMENT", days: "-1.5" }) }), TX);
  });

  it("accepts 999.9 and a numeric input", async () => {
    await leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, days: 999.9 });
    expect(ledger.insertEntry.mock.calls[0][0].days).toBe(9999);
  });

  it("dates a row before the accrual start into the cycle that contains the accrual start", async () => {
    await leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, effectiveOn: "2026-06-01" });
    expect(ledger.insertEntry.mock.calls[0][0].cycleStart).toBe("2027-01-01");
  });

  it("stores a NULL cycle when no cycle of the employment contains that date", async () => {
    credit.lockEmployment.mockResolvedValue({ ...EMPLOYMENT, ended_on: "2026-06-30" });
    credit.listTerms.mockResolvedValue([{ startOn: "2026-03-01", categoryId: 5 }]);
    await leaveLedgerService.adjust(ADJUSTER, 41, { ...ADJUST, effectiveOn: "2026-05-01" });
    expect(ledger.insertEntry.mock.calls[0][0].cycleStart).toBeNull();
  });

  it("never reads the ESI flag or gender", async () => {
    await leaveLedgerService.adjust(ADJUSTER, 41, ADJUST);
    expect(credit.getPersonFlags).not.toHaveBeenCalled();
  });
});

// ---- Awaiting HR: list, carry forward, lapse ----

describe("leaveLedgerService.listAwaiting", () => {
  it("derives the old balance awaiting HR for the real person, with Emp No and never the Emp ID", async () => {
    const result = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(result).toEqual({
      items: [{ employmentId: 41, empNo: 1001, fullName: "Anu Thomas", leaveTypeId: 7, code: "CL", cycleStart: "2027-01-01", cycleEnd: "2027-08-31", remaining: "8.0", creditsPending: false }],
      total: 1,
      page: 1,
      pageSize: 25,
      truncated: false,
    });
    expect(credit.listCategoryChangeEmployments).toHaveBeenCalledWith(1, expect.objectContaining({ limit: 501 }));
    expect(credit.getPersonFlags).toHaveBeenCalledWith(77, undefined);
    expect(JSON.stringify(result)).not.toContain("555");
    expectNoEmpIdOrEsi(result);
  });

  it("looks at 500 category-change employments at most and says so with `truncated`", async () => {
    const ids = [41, ...Array.from({ length: 500 }, (_, i) => 1000 + i)];
    credit.listCategoryChangeEmployments.mockResolvedValue(ids);
    employmentRepository.getEmployment.mockImplementation(async (id) => (id === 41 ? { ...EMPLOYMENT, emp_id: 555 } : null));
    const result = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(result.truncated).toBe(true);
    expect(result.total).toBe(1);
    expect(employmentRepository.getEmployment).toHaveBeenCalledTimes(500);
    expect(employmentRepository.getEmployment).not.toHaveBeenCalledWith(1499);

    employmentRepository.getEmployment.mockClear();
    credit.listCategoryChangeEmployments.mockResolvedValue(ids.slice(0, 500));
    const exact = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(exact.truncated).toBe(false);
    expect(employmentRepository.getEmployment).toHaveBeenCalledTimes(500);
  });

  it("pages the derived list", async () => {
    credit.listCategoryChangeEmployments.mockResolvedValue([41, 42]);
    const result = await leaveLedgerService.listAwaiting(ADJUSTER, { page: 2, pageSize: 1 });
    expect(result.total).toBe(2);
    expect(result.items.map((i) => [i.employmentId, i.empNo])).toEqual([[42, 1002]]);
  });

  it("shows nothing once the cycle has been decided", async () => {
    ledger.listAllForEmployment.mockResolvedValue([...SCENARIO_LEDGER, { leaveTypeId: 7, entryKind: "LAPSE", creditKey: "L:2027-01-01", days: -80, effectiveOn: "2027-08-31", cycleStart: "2027-01-01" }]);
    await expect(leaveLedgerService.listAwaiting(ADJUSTER, {})).resolves.toMatchObject({ items: [], total: 0 });
  });

  it("flags a cycle whose credits are not all posted yet", async () => {
    ledger.listAllForEmployment.mockResolvedValue(credits(7));
    const { items } = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(items[0]).toMatchObject({ remaining: "8.0", creditsPending: true });
  });
});

describe("leaveLedgerService.carryForward", () => {
  const inserted = () => ledger.insertEntry.mock.calls.map(([e]) => e);

  it("carries the chosen days (C:out / C:in pair) and lapses the rest of the old cycle, in one transaction", async () => {
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, CARRY)).resolves.toEqual({ carried: "3.0", lapsed: "5.0", capped: false });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(credit.lockEmployment).toHaveBeenCalledWith(41, TX);
    expect(ledger.listAllForEmployment).toHaveBeenCalledWith(41, TX);
    const base = { campusId: 1, employmentId: 41, leaveTypeId: 7, createdBy: 10, note: "Moved to permanent" };
    expect(inserted()).toEqual([
      { ...base, cycleStart: "2027-01-01", entryKind: "CARRY_FORWARD", days: -30, effectiveOn: "2027-08-31", creditKey: "C:out:2027-01-01" },
      { ...base, cycleStart: "2027-09-01", entryKind: "CARRY_FORWARD", days: 30, effectiveOn: "2027-09-01", creditKey: "C:in:2027-01-01" },
      { ...base, cycleStart: "2027-01-01", entryKind: "LAPSE", days: -50, effectiveOn: "2027-08-31", creditKey: "L:2027-01-01" },
    ]);
    for (const call of ledger.insertEntry.mock.calls) expect(call[1]).toBe(TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const [event, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(event).toMatchObject({
      eventType: "LEAVE_CARRIED_FORWARD",
      newValues: { employmentId: 41, leaveTypeId: 7, cycleStart: "2027-01-01", requested: "3.0", carried: "3.0", lapsed: "5.0", capped: false, notePresent: true },
    });
    expect(JSON.stringify(event)).not.toContain("Moved to permanent");
    expectNoEmpIdOrEsi(event);
  });

  it("cuts the carry to the new category's max_balance headroom and lapses the rest", async () => {
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "6" })).resolves.toEqual({ carried: "5.0", lapsed: "3.0", capped: true });
    expect(inserted().map((e) => [e.creditKey, e.days])).toEqual([
      ["C:out:2027-01-01", -50],
      ["C:in:2027-01-01", 50],
      ["L:2027-01-01", -30],
    ]);
  });

  it("writes the same rows, keys and dates as CARRY_ALL would when HR carries the whole remainder", async () => {
    await leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "8" });
    const auto = planPosting({
      employment: { startedOn: EMPLOYMENT.started_on, endedOn: null },
      terms: TERMS,
      ...RULES(),
      policy: { ...POLICY, categoryChangeBalance: "CARRY_ALL" },
      ledger: SCENARIO_LEDGER,
      person: { gender: null, isEsi: false },
      asOf: "2028-03-01",
    }).entries.filter((e) => e.leaveTypeId === 7 && /2027-01-01$/.test(e.creditKey) && e.entryKind !== "CREDIT");
    const pick = (e) => ({ entryKind: e.entryKind, days: e.days, effectiveOn: e.effectiveOn, cycleStart: e.cycleStart, creditKey: e.creditKey });
    expect(inserted().map(pick)).toEqual(auto.map(pick));
  });

  it("writes only the lapse when the headroom is 0", async () => {
    credit.loadRules.mockImplementation(async () => {
      const r = RULES();
      r.rules.get(6).set(7, rule({ maxBalance: 0.5 }));
      return r;
    });
    // headroom = 5 tenths - (80 - 80) = 5: carry 0.5, lapse 7.5
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "8" })).resolves.toEqual({ carried: "0.5", lapsed: "7.5", capped: true });
    credit.loadRules.mockImplementation(async () => {
      const r = RULES();
      r.rules.get(6).set(7, rule({ maxBalance: 0 }));
      return r;
    });
    ledger.insertEntry.mockClear();
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "8" })).resolves.toEqual({ carried: "0.0", lapsed: "8.0", capped: true });
    expect(inserted().map((e) => e.creditKey)).toEqual(["L:2027-01-01"]);
  });

  it("refuses more days than are waiting", async () => {
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "8.1" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { days: [expect.stringMatching(/8\.0/)] } });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a cycle that is not awaiting HR", async () => {
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, cycleStart: "2027-09-01" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/Nothing is waiting for HR for this leave type/) });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses once the cycle has been decided (a C:out already in the ledger)", async () => {
    ledger.listAllForEmployment.mockResolvedValue([
      ...SCENARIO_LEDGER,
      { leaveTypeId: 7, entryKind: "CARRY_FORWARD", creditKey: "C:out:2027-01-01", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-01-01" },
    ]);
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, CARRY)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses while credits of that old cycle are still to be posted", async () => {
    ledger.listAllForEmployment.mockResolvedValue(credits(7));
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, CARRY)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/still to be posted/) });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("turns a duplicate key (someone else decided at the same moment) into a friendly conflict, with no audit", async () => {
    ledger.insertEntry.mockResolvedValueOnce(1).mockRejectedValueOnce(dup());
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, CARRY)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/already decided/) });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses 0 days and a missing reason before opening a transaction", async () => {
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "0" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, note: "" })).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("re-derives for the real person under the lock (the flags are read on the transaction connection)", async () => {
    await leaveLedgerService.carryForward(ADJUSTER, 41, CARRY);
    expect(credit.getPersonFlags).toHaveBeenCalledWith(77, TX);
  });
});

// The person's gender and ESI flag change which old-cycle credits are still due, so the derivation must use the real person,
// and nothing about them may leave the service.
describe("awaiting HR uses the real person, and never shows the flags", () => {
  const OPENING_ROW = { leaveTypeId: 7, entryKind: "OPENING", creditKey: "OPENING", days: 25, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" };
  const withType7 = (typePatch = {}, rulePatch = {}) =>
    credit.loadRules.mockImplementation(async () => {
      const r = RULES();
      r.leaveTypes.set(7, { ...r.leaveTypes.get(7), ...typePatch });
      r.rules.get(5).set(7, rule(rulePatch));
      return r;
    });
  const noFlags = (value) => {
    expectNoEmpIdOrEsi(value);
    expect(keysOf(value).filter((k) => /gender/i.test(k))).toEqual([]);
    expect(JSON.stringify(value)).not.toMatch(/FEMALE|MALE/);
  };

  it("an ESI employee on an excludes-ESI rule: no phantom pending credits, so the old balance is decidable", async () => {
    withType7({}, { excludesEsi: true });
    credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: true });
    ledger.listAllForEmployment.mockResolvedValue([OPENING_ROW]); // real posting never credited her old cycle
    const list = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(list.items).toEqual([expect.objectContaining({ leaveTypeId: 7, cycleStart: "2027-01-01", remaining: "2.5", creditsPending: false })]);
    noFlags(list);

    await expect(leaveLedgerService.carryForward(ADJUSTER, 41, { ...CARRY, days: "2.5" })).resolves.toEqual({ carried: "2.5", lapsed: "0.0", capped: false });
    expect(ledger.insertEntry.mock.calls.map(([e]) => [e.creditKey, e.days])).toEqual([
      ["C:out:2027-01-01", -25],
      ["C:in:2027-01-01", 25],
    ]);
    noFlags(auditService.record.mock.calls[0][0]);

    await expect(leaveLedgerService.lapseAwaiting(ADJUSTER, 41, LAPSE)).resolves.toEqual({ lapsed: "2.5" });
    noFlags(auditService.record.mock.calls[1][0]);
  });

  it("a female-only type and a MALE or unknown-gender person: no phantom pending credits", async () => {
    withType7({ genderRestriction: "FEMALE" });
    ledger.listAllForEmployment.mockResolvedValue([OPENING_ROW]);
    for (const gender of ["MALE", null]) {
      credit.getPersonFlags.mockResolvedValue({ gender, isEsi: false });
      const list = await leaveLedgerService.listAwaiting(ADJUSTER, {});
      expect(list.items).toEqual([expect.objectContaining({ leaveTypeId: 7, remaining: "2.5", creditsPending: false })]);
      noFlags(list);
    }
    await expect(leaveLedgerService.lapseAwaiting(ADJUSTER, 41, LAPSE)).resolves.toEqual({ lapsed: "2.5" });
  });

  it("a female-only type and a female person with a credit still to post: pending, and the decision is refused", async () => {
    withType7({ genderRestriction: "FEMALE" });
    credit.getPersonFlags.mockResolvedValue({ gender: "FEMALE", isEsi: false });
    ledger.listAllForEmployment.mockResolvedValue(credits(7)); // the August credit is due but not posted
    const list = await leaveLedgerService.listAwaiting(ADJUSTER, {});
    expect(list.items).toEqual([expect.objectContaining({ leaveTypeId: 7, remaining: "8.0", creditsPending: true })]);
    noFlags(list);
    for (const call of [() => leaveLedgerService.carryForward(ADJUSTER, 41, CARRY), () => leaveLedgerService.lapseAwaiting(ADJUSTER, 41, LAPSE)]) {
      const error = await call().catch((e) => e);
      expect(error).toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/Run Process credits/) });
      expect(error.message).not.toMatch(/FEMALE|ESI|gender/i);
    }
    expect(ledger.insertEntry).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("leaveLedgerService.lapseAwaiting", () => {
  it("lapses the whole remainder with L:<cycleStart> and audits LEAVE_LAPSED", async () => {
    await expect(leaveLedgerService.lapseAwaiting(ADJUSTER, 41, LAPSE)).resolves.toEqual({ lapsed: "8.0" });
    expect(ledger.insertEntry).toHaveBeenCalledTimes(1);
    expect(ledger.insertEntry).toHaveBeenCalledWith(
      { campusId: 1, employmentId: 41, leaveTypeId: 7, createdBy: 10, cycleStart: "2027-01-01", entryKind: "LAPSE", days: -80, effectiveOn: "2027-08-31", creditKey: "L:2027-01-01", note: "Not carried" },
      TX,
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "LEAVE_LAPSED", entityId: 901, newValues: { employmentId: 41, leaveTypeId: 7, cycleStart: "2027-01-01", lapsed: "8.0", notePresent: true } }),
      TX,
    );
  });

  it("refuses a cycle that is not awaiting HR, and a duplicate becomes a friendly conflict", async () => {
    await expect(leaveLedgerService.lapseAwaiting(ADJUSTER, 41, { ...LAPSE, cycleStart: "2026-03-01" })).rejects.toMatchObject({ code: "CONFLICT" });
    ledger.insertEntry.mockRejectedValueOnce(dup());
    await expect(leaveLedgerService.lapseAwaiting(ADJUSTER, 41, LAPSE)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/already decided/) });
  });
});

// ---- The debit of an approved leave application and its reversal ----

describe("postDebits (the approved action of a leave application)", () => {
  const actor = makeActor({ id: 10 });
  const entries = (tenths) => [{ leaveTypeId: 7, tenths, effectiveOn: "2028-03-05" }];
  const call = (tenths) => leaveLedgerService.postDebits(TX, actor, { employmentId: 41, applicationId: 500, applicationLabel: "LV-2028-000007", entries: entries(tenths) });

  it("writes one DEBIT row per entry, negative, linked to the application, and audits it", async () => {
    ledger.sumsByType.mockResolvedValue(new Map([["41:7", 30]]));
    await call(20);
    expect(ledger.insertEntry).toHaveBeenCalledTimes(1);
    expect(ledger.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ employmentId: 41, leaveTypeId: 7, entryKind: "DEBIT", days: -20, effectiveOn: "2028-03-05", creditKey: null, leaveApplicationId: 500, note: "Leave LV-2028-000007", createdBy: 10 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "LEAVE_BALANCE_ADJUSTED", newValues: expect.objectContaining({ kind: "DEBIT", days: "-2.0", applicationId: 500 }) }), TX);
  });

  it("checks the balance again and refuses, writing nothing, when it no longer covers the days", async () => {
    ledger.sumsByType.mockResolvedValue(new Map([["41:7", 10]]));
    await expect(call(20)).rejects.toMatchObject({ code: "CONFLICT", message: "The balance no longer covers this leave." });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("refuses a leave type that is not a type of this campus", async () => {
    await expect(leaveLedgerService.postDebits(TX, actor, { employmentId: 41, applicationId: 500, applicationLabel: "LV", entries: [{ leaveTypeId: 999, tenths: 10, effectiveOn: "2028-03-05" }] })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });
});

describe("reverseDebits (cancelling an approved leave)", () => {
  const actor = makeActor({ id: 10 });
  const debit = { id: 5, leaveTypeId: 7, entryKind: "DEBIT", days: -20, effectiveOn: "2028-03-05", cycleStart: "2028-01-01", reversesEntryId: null };
  const reverse = () => leaveLedgerService.reverseDebits(TX, actor, { employmentId: 41, applicationId: 500 });

  it("writes one REVERSAL row for each debit, giving the days back, and reports how many", async () => {
    ledger.listForApplication.mockResolvedValue([debit]);
    ledger.listAllForEmployment.mockResolvedValue([]);
    await expect(reverse()).resolves.toBe(1);
    expect(ledger.insertEntry).toHaveBeenCalledTimes(1);
    expect(ledger.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryKind: "REVERSAL", days: 20, reversesEntryId: 5, leaveApplicationId: 500, leaveTypeId: 7, cycleStart: "2028-01-01" }), TX);
  });

  it("is idempotent: a debit that already has a reversal is not reversed again", async () => {
    ledger.listForApplication.mockResolvedValue([debit, { id: 6, leaveTypeId: 7, entryKind: "REVERSAL", days: 20, effectiveOn: "2028-03-02", cycleStart: "2028-01-01", reversesEntryId: 5 }]);
    await expect(reverse()).resolves.toBe(0);
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("lapses the days again when their leave year has already lapsed (they are not given back)", async () => {
    ledger.listForApplication.mockResolvedValue([debit]);
    ledger.listAllForEmployment.mockResolvedValue([{ leaveTypeId: 7, entryKind: "LAPSE", creditKey: "L:2028-01-01", days: -50, effectiveOn: "2028-12-31", cycleStart: "2028-01-01" }]);
    await expect(reverse()).resolves.toBe(1);
    expect(ledger.insertEntry).toHaveBeenCalledTimes(2);
    expect(ledger.insertEntry).toHaveBeenLastCalledWith(expect.objectContaining({ entryKind: "LAPSE", days: -20, creditKey: "LR:5", leaveTypeId: 7 }), TX);
  });
});

