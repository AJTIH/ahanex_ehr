import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { scopeAllows } from "@/lib/auth/scope";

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
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({
  insertEntry: vi.fn(),
  insertEntryIgnoreDuplicate: vi.fn(),
  listForEmployment: vi.fn(),
  countForEmployment: vi.fn(),
  sumsByType: vi.fn(),
  listAllForEmployment: vi.fn(),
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

const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const employmentRepository = await import("@/features/employee/repositories/employmentRepository");
const { leaveCreditPolicyService } = await import("@/features/leave-balance/services/leaveCreditPolicyService");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { logger } = await import("@/lib/logger");
const { leaveCreditService } = await import("@/features/leave-balance/services/leaveCreditService");

// The story (today = 2027-03-15 in Asia/Kolkata; accrual from 2027-01-01): three employees joined on 2026-03-01 in category 5,
// whose rules credit 12 days a year monthly (1.0 day on the 1st of each month) for casual leave CL (7), the female-only ML (8)
// and SL (11, excludes ESI employees); OLD (9) is an inactive type. Due in 2027 so far: the credits of 1 Jan, 1 Feb, 1 Mar.
//   Anu (41, person 77)    female, ESI      CL of 1 Jan already posted -> CL Feb + Mar, ML x3; SL not eligible   = 5 rows
//   Meera (42, person 78)  female, not ESI  -> CL x3, ML x3, SL x3                                             = 9 rows
//   Joseph (43, person 79) male, not ESI    -> CL x3, SL x3; ML not eligible (org 9)                           = 6 rows
const POLICY = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
const HEADS = [
  { employmentId: 41, personId: 77, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30 },
  { employmentId: 42, personId: 78, empNo: 1002, fullName: "Meera Nair", organizationId: 3, departmentId: 31 },
  { employmentId: 43, personId: 79, empNo: 2001, fullName: "Joseph Mathew", organizationId: 9, departmentId: 90 },
];
const PERSON_OF = { 41: 77, 42: 78, 43: 79 };
const FLAGS = { 77: { gender: "FEMALE", isEsi: true }, 78: { gender: "FEMALE", isEsi: false }, 79: { gender: "MALE", isEsi: false } };
const TERMS = [{ startOn: "2026-03-01", categoryId: 5 }];
const rule = (patch = {}) => ({ daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, ...patch });
const type = (code, patch = {}) => ({ code, isActive: true, yearBasis: "COMMON_DATE", genderRestriction: "ANY", doctorsOnly: false, ...patch });
const RULES = () => ({
  leaveTypes: new Map([
    [7, type("CL")],
    [8, type("ML", { genderRestriction: "FEMALE" })],
    [9, type("OLD", { isActive: false })],
    [11, type("SL")],
  ]),
  rules: new Map([[5, new Map([[7, rule()], [8, rule()], [11, rule({ excludesEsi: true })]])]]),
});
const ANU_LEDGER = [{ leaveTypeId: 7, entryKind: "CREDIT", creditKey: "M:2027-01-01:1", days: 10, effectiveOn: "2027-01-01", cycleStart: "2027-01-01" }];

const PROCESSOR = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.PROCESS"] });

// Every key of a value, at any depth.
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
// Nothing about ESI or gender, and never the Emp ID (key or the mocked value 555).
const expectNothingPersonal = (value) => {
  const keys = keysOf(value);
  expect(keys.filter((k) => /esi|gender/i.test(k))).toEqual([]);
  expect(keys.filter((k) => /^emp_?id$/i.test(k))).toEqual([]);
  const text = JSON.stringify(value);
  expect(text).not.toMatch(/ESI_EXCLUDED|GENDER|FEMALE|MALE/);
  expect(text).not.toContain("555");
};
const inserted = () => ledger.insertEntryIgnoreDuplicate.mock.calls.map(([e]) => e);

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-15T06:00:00Z")); // 11:30 on 2027-03-15 in Asia/Kolkata
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  vi.clearAllMocks();
  leaveCreditPolicyService.getPolicy.mockResolvedValue(POLICY);
  credit.listEmploymentsForRun.mockImplementation(async (campusId, { scope, filters = {}, limit }) =>
    HEADS.filter((h) => filters.employmentId == null || h.employmentId === filters.employmentId)
      .filter((h) => scopeAllows(scope, { organizationId: h.organizationId, departmentId: h.departmentId }))
      .slice(0, limit),
  );
  credit.loadRules.mockImplementation(async () => RULES());
  credit.listTerms.mockResolvedValue(TERMS);
  credit.getPersonFlags.mockImplementation(async (personId) => FLAGS[personId] ?? { gender: null, isEsi: false });
  credit.lockEmployment.mockImplementation(async (id) => ({ id, campus_id: 1, person_id: PERSON_OF[id] ?? 80, started_on: "2026-03-01", ended_on: null }));
  employmentRepository.getEmployment.mockImplementation(async (id) => ({
    id,
    campus_id: 1,
    person_id: PERSON_OF[id] ?? 80,
    emp_id: 555,
    started_on: "2026-03-01",
    ended_on: null,
    end_reason: null,
  }));
  ledger.listAllForEmployment.mockImplementation(async (id) => (id === 41 ? ANU_LEDGER : []));
  ledger.insertEntryIgnoreDuplicate.mockResolvedValue(true);
});

// ---- Authorization ----

const untouched = () => {
  expect(credit.listEmploymentsForRun).not.toHaveBeenCalled();
  expect(credit.loadRules).not.toHaveBeenCalled();
  expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
  expect(credit.getPersonFlags).not.toHaveBeenCalled();
  expect(withTransaction).not.toHaveBeenCalled();
  expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};

authorizationCases({
  name: "leaveCreditService.preview",
  right: "HR.LEAVE.PROCESS",
  call: (a) => leaveCreditService.preview(a, {}),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { departmentIds: [999] } },
  outsideSeesNothing: (result) => {
    expect(result.employees).toEqual([]);
    expect(result.totals).toEqual({ employees: 0, rows: 0, days: "0.0", alreadyCredited: 0 });
  },
  untouched,
});
authorizationCases({
  name: "leaveCreditService.post",
  right: "HR.LEAVE.PROCESS",
  call: (a) => leaveCreditService.post(a, {}),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { departmentIds: [999] } },
  outsideSeesNothing: (result) => {
    expect(result).toMatchObject({ employees: 0, rows: 0, alreadyCredited: 0, failed: [] });
    expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();
  },
  untouched,
});

describe("leaveCreditService authorization and scope", () => {
  it("refuses a user without HR.LEAVE.PROCESS (FORBIDDEN) even when they hold the other leave rights", async () => {
    const actor = makeActor({ permissions: ["HR.LEAVE.ACCESS", "HR.LEAVE.VIEW", "HR.LEAVE.ADJUST"] });
    await expect(leaveCreditService.preview(actor, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(leaveCreditService.post(actor, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    untouched();
    expect(leaveCreditPolicyService.getPolicy).not.toHaveBeenCalled();
  });

  it("checks the right before validating the input", async () => {
    const actor = makeActor({ permissions: ["DASHBOARD.VIEW"] });
    await expect(leaveCreditService.post(actor, { asOf: "not a date" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("passes the actor's scope, the filters, the accrual start and an explicit limit of 501 to SQL", async () => {
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.PROCESS": { organizationIds: [3] } } });
    const result = await leaveCreditService.preview(actor, { organizationId: "3", departmentId: "", employmentCategoryId: 5, asOf: "2027-02-15" });
    expect(credit.listEmploymentsForRun).toHaveBeenCalledTimes(1);
    const [campusId, options] = credit.listEmploymentsForRun.mock.calls[0];
    expect(campusId).toBe(1);
    expect(options.scope).toMatchObject({ all: false, organizationIds: [3], departmentIds: [] });
    expect(options.user).toBe(actor);
    expect(options.filters).toEqual({ accrualStartDate: "2027-01-01", organizationId: 3, departmentId: null, employmentCategoryId: 5, employmentId: null });
    expect(options.limit).toBe(501);
    // Only the scoped list is planned: Joseph (organization 9) is never looked at.
    expect(result.employees.map((e) => e.employmentId)).toEqual([41, 42]);
    expect(employmentRepository.getEmployment.mock.calls.map(([id]) => id).sort()).toEqual([41, 42]);
    expect(ledger.listAllForEmployment.mock.calls.map(([id]) => id).sort()).toEqual([41, 42]);
  });

  it("posts only the employments of the scoped list", async () => {
    const actor = makeActor({ permissions: [], scoped: { "HR.LEAVE.PROCESS": { organizationIds: [3] } } });
    const result = await leaveCreditService.post(actor, {});
    expect(credit.lockEmployment.mock.calls.map(([id]) => id)).toEqual([41, 42]);
    expect(new Set(inserted().map((e) => e.employmentId))).toEqual(new Set([41, 42]));
    expect(result).toMatchObject({ employees: 2, rows: 14 });
  });
});

// ---- Input ----

describe("leaveCreditService input", () => {
  it("refuses an as-of date in the future (validation error) before reading anything", async () => {
    for (const call of [() => leaveCreditService.preview(PROCESSOR, { asOf: "2027-03-16" }), () => leaveCreditService.post(PROCESSOR, { asOf: "2027-03-16" })]) {
      await expect(call()).rejects.toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { asOf: [expect.stringMatching(/future/)] } });
    }
    expect(leaveCreditPolicyService.getPolicy).not.toHaveBeenCalled();
    untouched();
  });

  it("refuses a date that is not a real date", async () => {
    for (const asOf of ["2027-02-30", "15-03-2027", "abc", 20270301]) {
      await expect(leaveCreditService.preview(PROCESSOR, { asOf })).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(credit.listEmploymentsForRun).not.toHaveBeenCalled();
  });

  it("refuses a bad filter id", async () => {
    await expect(leaveCreditService.preview(PROCESSOR, { departmentId: "x" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(leaveCreditService.preview(PROCESSOR, { employmentId: -4 })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("defaults the as-of date to today in Asia/Kolkata, and accepts today and earlier dates", async () => {
    await expect(leaveCreditService.preview(PROCESSOR, {})).resolves.toMatchObject({ asOf: "2027-03-15" });
    await expect(leaveCreditService.preview(PROCESSOR, { asOf: "" })).resolves.toMatchObject({ asOf: "2027-03-15" });
    await expect(leaveCreditService.preview(PROCESSOR, { asOf: " 2027-03-15 " })).resolves.toMatchObject({ asOf: "2027-03-15" });
    await expect(leaveCreditService.preview(PROCESSOR, { asOf: "2027-02-01" })).resolves.toMatchObject({ asOf: "2027-02-01" });
    await expect(leaveCreditService.preview(PROCESSOR)).resolves.toMatchObject({ asOf: "2027-03-15" });
  });

  it("refuses more than 500 employments with 'narrow the scope', before planning or writing", async () => {
    const many = (n) => Array.from({ length: n }, (_, i) => ({ ...HEADS[1], employmentId: 1000 + i, personId: 80, empNo: 5000 + i }));
    credit.listEmploymentsForRun.mockResolvedValue(many(501));
    for (const call of [() => leaveCreditService.preview(PROCESSOR, {}), () => leaveCreditService.post(PROCESSOR, {})]) {
      await expect(call()).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/narrow the scope/i) });
    }
    expect(credit.loadRules).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
    expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();

    credit.listEmploymentsForRun.mockResolvedValue(many(500));
    const result = await leaveCreditService.preview(PROCESSOR, {});
    expect(result.totals.employees).toBe(500);
  });
});

// ---- Preview ----

describe("leaveCreditService.preview", () => {
  it("returns per employee the rows that would be posted and the reasons for what would not", async () => {
    const result = await leaveCreditService.preview(PROCESSOR, {});
    expect(result.asOf).toBe("2027-03-15");
    expect(result.employees[0]).toEqual({
      employmentId: 41,
      empNo: 1001,
      fullName: "Anu Thomas",
      rows: [
        { leaveTypeId: 7, code: "CL", days: "1.0", entryKind: "CREDIT", effectiveOn: "2027-02-01" },
        { leaveTypeId: 7, code: "CL", days: "1.0", entryKind: "CREDIT", effectiveOn: "2027-03-01" },
        { leaveTypeId: 8, code: "ML", days: "1.0", entryKind: "CREDIT", effectiveOn: "2027-01-01" },
        { leaveTypeId: 8, code: "ML", days: "1.0", entryKind: "CREDIT", effectiveOn: "2027-02-01" },
        { leaveTypeId: 8, code: "ML", days: "1.0", entryKind: "CREDIT", effectiveOn: "2027-03-01" },
      ],
      // ESI_EXCLUDED is shown as NOT_ELIGIBLE; the already-posted CL credit of 1 Jan is only counted.
      skipped: [
        { code: "OLD", reason: "INACTIVE_TYPE", onDate: null },
        { code: "SL", reason: "NOT_ELIGIBLE", onDate: "2027-01-01" },
      ],
    });
    expect(result.employees[1].rows).toHaveLength(9);
    expect(result.employees[1].skipped).toEqual([{ code: "OLD", reason: "INACTIVE_TYPE", onDate: null }]);
    // GENDER is shown as NOT_ELIGIBLE too.
    expect(result.employees[2]).toMatchObject({ employmentId: 43, empNo: 2001, fullName: "Joseph Mathew" });
    expect(result.employees[2].rows.map((r) => r.code)).toEqual(["CL", "CL", "CL", "SL", "SL", "SL"]);
    expect(result.employees[2].skipped).toEqual([
      { code: "ML", reason: "NOT_ELIGIBLE", onDate: "2027-01-01" },
      { code: "OLD", reason: "INACTIVE_TYPE", onDate: null },
    ]);
    expect(result.totals).toEqual({ employees: 3, rows: 20, days: "20.0", alreadyCredited: 1 });
    expect(result.failed).toEqual([]);
  });

  it("writes nothing: no transaction, no lock, no insert, no audit", async () => {
    await leaveCreditService.preview(PROCESSOR, {});
    expect(withTransaction).not.toHaveBeenCalled();
    expect(credit.lockEmployment).not.toHaveBeenCalled();
    expect(ledger.insertEntry).not.toHaveBeenCalled();
    expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("contains no ESI or gender field or value, and no Emp ID", async () => {
    const result = await leaveCreditService.preview(PROCESSOR, {});
    expectNothingPersonal(result);
    // The flags were read (to plan for the real person), but only for the employments in the list.
    expect(credit.getPersonFlags.mock.calls.map(([personId]) => personId).sort()).toEqual([77, 78, 79]);
  });

  it("reads the policy and the category rules once per run", async () => {
    await leaveCreditService.preview(PROCESSOR, {});
    expect(leaveCreditPolicyService.getPolicy).toHaveBeenCalledTimes(1);
    expect(credit.loadRules).toHaveBeenCalledTimes(1);
    expect(credit.loadRules).toHaveBeenCalledWith(1);
  });

  it("shows nothing due for an as-of date before the accrual start, and says so with the start date", async () => {
    const result = await leaveCreditService.preview(PROCESSOR, { asOf: "2026-12-31" });
    expect(result).toEqual({
      asOf: "2026-12-31",
      employees: [
        { employmentId: 41, empNo: 1001, fullName: "Anu Thomas", rows: [], skipped: [] },
        { employmentId: 42, empNo: 1002, fullName: "Meera Nair", rows: [], skipped: [] },
        { employmentId: 43, empNo: 2001, fullName: "Joseph Mathew", rows: [], skipped: [] },
      ],
      totals: { employees: 3, rows: 0, days: "0.0", alreadyCredited: 0 },
      failed: [],
      beforeAccrualStart: true,
      accrualStartDate: "2027-01-01",
    });
    // Nothing is planned: no employment, ledger or person flag is read.
    expect(employmentRepository.getEmployment).not.toHaveBeenCalled();
    expect(ledger.listAllForEmployment).not.toHaveBeenCalled();
    expect(credit.getPersonFlags).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("has no beforeAccrualStart flag from the accrual start date on", async () => {
    const onTheDay = await leaveCreditService.preview(PROCESSOR, { asOf: "2027-01-01" });
    expect(onTheDay).not.toHaveProperty("beforeAccrualStart");
    expect(onTheDay).not.toHaveProperty("accrualStartDate");
    expect(onTheDay.totals.rows).toBeGreaterThan(0);
  });

  it("reports an employee it cannot plan in `failed` with a safe message, and shows the rest", async () => {
    employmentRepository.getEmployment.mockImplementation(async (id) => (id === 42 ? null : { id, campus_id: 1, person_id: PERSON_OF[id], emp_id: 555, started_on: "2026-03-01", ended_on: null }));
    const result = await leaveCreditService.preview(PROCESSOR, {});
    expect(result.employees.map((e) => e.employmentId)).toEqual([41, 43]);
    expect(result.failed).toEqual([{ empNo: 1002, message: "Employee not found." }]);
    expect(result.totals).toMatchObject({ employees: 2, rows: 11 });
  });
});

// ---- Post ----

describe("leaveCreditService.post", () => {
  it("posts each employment in its own transaction, under the lock, with the plan made fresh under the lock", async () => {
    const result = await leaveCreditService.post(PROCESSOR, {});
    expect(result).toEqual({ asOf: "2027-03-15", employees: 3, rows: 20, days: "20.0", alreadyCredited: 0, failed: [] });
    expect(withTransaction).toHaveBeenCalledTimes(3);
    expect(credit.lockEmployment.mock.calls).toEqual([[41, TX], [42, TX], [43, TX]]);
    expect(credit.listTerms).toHaveBeenCalledWith(41, TX);
    expect(ledger.listAllForEmployment).toHaveBeenCalledWith(41, TX);
    expect(credit.getPersonFlags).toHaveBeenCalledWith(77, TX);
    expect(credit.lockEmployment.mock.invocationCallOrder[0]).toBeLessThan(ledger.listAllForEmployment.mock.invocationCallOrder[0]);
    expect(employmentRepository.getEmployment).not.toHaveBeenCalled();
    for (const call of ledger.insertEntryIgnoreDuplicate.mock.calls) expect(call[1]).toBe(TX);
    expect(ledger.insertEntry).not.toHaveBeenCalled();
  });

  it("writes exactly the planned rows, with the credit keys and the actor", async () => {
    await leaveCreditService.post(PROCESSOR, {});
    expect(inserted()[0]).toEqual({
      campusId: 1,
      employmentId: 41,
      leaveTypeId: 7,
      cycleStart: "2027-01-01",
      entryKind: "CREDIT",
      days: 10,
      effectiveOn: "2027-02-01",
      creditKey: "M:2027-01-01:2",
      note: null,
      createdBy: 10,
    });
    expect(inserted().filter((e) => e.employmentId === 41).map((e) => [e.leaveTypeId, e.creditKey])).toEqual([
      [7, "M:2027-01-01:2"],
      [7, "M:2027-01-01:3"],
      [8, "M:2027-01-01:1"],
      [8, "M:2027-01-01:2"],
      [8, "M:2027-01-01:3"],
    ]);
    // Never a row for a skipped credit: no SL for the ESI employee, no ML for the male one, nothing of the inactive type.
    expect(inserted().filter((e) => e.employmentId === 41 && e.leaveTypeId === 11)).toEqual([]);
    expect(inserted().filter((e) => e.employmentId === 43 && e.leaveTypeId === 8)).toEqual([]);
    expect(inserted().filter((e) => e.leaveTypeId === 9)).toEqual([]);
  });

  it("records one LEAVE_CREDITS_POSTED audit row per employment, counts and days only, in its transaction", async () => {
    await leaveCreditService.post(PROCESSOR, {});
    expect(auditService.record).toHaveBeenCalledTimes(3);
    const [event, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(event).toEqual({
      actorUserId: 10,
      campusId: 1,
      ipAddress: "10.0.0.2",
      entityType: "employments",
      entityId: 41,
      eventType: "LEAVE_CREDITS_POSTED",
      summary: "Leave credits posted as of 2027-03-15: 5 ledger rows, 5.0 days credited",
      newValues: { asOf: "2027-03-15", rows: 5, credits: 5, lapses: 0, carryForwards: 0, days: "5.0", alreadyCredited: 0 },
    });
    expect(auditService.record.mock.calls.map(([e]) => [e.entityId, e.newValues.rows, e.newValues.days])).toEqual([
      [41, 5, "5.0"],
      [42, 9, "9.0"],
      [43, 6, "6.0"],
    ]);
    for (const [e] of auditService.record.mock.calls) expectNothingPersonal(e);
  });

  it("counts inserts refused by the unique key as already credited, and audits nothing when nothing was written", async () => {
    ledger.insertEntryIgnoreDuplicate.mockResolvedValue(false);
    const result = await leaveCreditService.post(PROCESSOR, {});
    expect(result).toEqual({ asOf: "2027-03-15", employees: 3, rows: 0, days: "0.0", alreadyCredited: 20, failed: [] });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("counts a partly duplicate run correctly", async () => {
    ledger.insertEntryIgnoreDuplicate.mockResolvedValueOnce(false).mockResolvedValue(true);
    const result = await leaveCreditService.post(PROCESSOR, {});
    expect(result).toMatchObject({ employees: 3, rows: 19, days: "19.0", alreadyCredited: 1 });
    expect(auditService.record.mock.calls[0][0].newValues).toEqual({ asOf: "2027-03-15", rows: 4, credits: 4, lapses: 0, carryForwards: 0, days: "4.0", alreadyCredited: 1 });
  });

  it("collects a failing employment with a safe message and goes on with the rest", async () => {
    const sqlError = Object.assign(new Error("Deadlock found: SELECT esi_status FROM person_statutory"), { code: "ER_LOCK_DEADLOCK", sqlMessage: "Deadlock found" });
    credit.lockEmployment.mockImplementation(async (id) => {
      if (id === 42) throw sqlError;
      return { id, campus_id: 1, person_id: PERSON_OF[id], started_on: "2026-03-01", ended_on: null };
    });
    ledger.insertEntryIgnoreDuplicate.mockImplementation(async (entry) => {
      if (entry.employmentId === 43 && entry.leaveTypeId === 11) throw new Error("CHECK constraint failed");
      return true;
    });
    const result = await leaveCreditService.post(PROCESSOR, {});
    const generic = "The leave credits of this employee could not be posted. Try again for this employee alone.";
    expect(result).toEqual({
      asOf: "2027-03-15",
      employees: 1,
      rows: 5,
      days: "5.0",
      alreadyCredited: 0,
      failed: [
        { empNo: 1002, message: generic },
        { empNo: 2001, message: generic },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/SELECT|esi|CHECK/i);
    // The failed employments' transactions threw, so nothing of theirs is audited.
    expect(auditService.record.mock.calls.map(([e]) => e.entityId)).toEqual([41]);
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it("refuses an employment the lock finds on another campus (NOT_FOUND in `failed`)", async () => {
    credit.lockEmployment.mockImplementation(async (id) => ({ id, campus_id: id === 41 ? 2 : 1, person_id: PERSON_OF[id], started_on: "2026-03-01", ended_on: null }));
    const result = await leaveCreditService.post(PROCESSOR, {});
    expect(result.failed).toEqual([{ empNo: 1001, message: "Employee not found." }]);
    expect(inserted().filter((e) => e.employmentId === 41)).toEqual([]);
    expect(result).toMatchObject({ employees: 2, rows: 15 });
  });

  it("writes nothing for an as-of date before the accrual start", async () => {
    const result = await leaveCreditService.post(PROCESSOR, { asOf: "2026-12-31" });
    expect(result).toEqual({ asOf: "2026-12-31", employees: 3, rows: 0, days: "0.0", alreadyCredited: 0, failed: [], beforeAccrualStart: true, accrualStartDate: "2027-01-01" });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(credit.lockEmployment).not.toHaveBeenCalled();
    expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("reads the policy and the rules once per run, outside the transactions", async () => {
    await leaveCreditService.post(PROCESSOR, {});
    expect(leaveCreditPolicyService.getPolicy).toHaveBeenCalledTimes(1);
    expect(credit.loadRules).toHaveBeenCalledTimes(1);
    expect(credit.loadRules).toHaveBeenCalledWith(1);
    expect(credit.loadRules.mock.invocationCallOrder[0]).toBeLessThan(withTransaction.mock.invocationCallOrder[0]);
  });

  it("returns and logs nothing about ESI or gender", async () => {
    const result = await leaveCreditService.post(PROCESSOR, {});
    expectNothingPersonal(result);
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/FEMALE|MALE|isEsi/);
  });
});
