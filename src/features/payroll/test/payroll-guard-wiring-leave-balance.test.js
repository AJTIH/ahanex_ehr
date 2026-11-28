import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { LOCKED_TEXT, lockConn, periodReads } from "./lock-conn.js";

// Task 5, the leave ledger: HR's opening balance / adjustment rows (refused with the lock message) and the credit run, a batch that DEFERS the rows
// dated in a locked payroll month instead of failing (design section 8). The real guard runs against a fake connection (lock-conn.js).
// The bulk opening-balance screen's deferral is tested in src/features/leave-balance/test/leave-opening-bulk-service.test.js.

let conn = lockConn();
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(async (fn) => fn(conn)) }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn() } }));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({
  insertEntry: vi.fn(async () => 900),
  insertEntryIgnoreDuplicate: vi.fn(async () => true),
  listAllForEmployment: vi.fn(async () => []),
  listOpeningKeys: vi.fn(async () => new Map()),
  sumsByType: vi.fn(async () => new Map()),
  listForApplication: vi.fn(async () => []),
}));
vi.mock("@/features/leave-balance/repositories/leaveCreditRepository", () => ({
  lockEmployment: vi.fn(),
  listEmploymentsForRun: vi.fn(),
  listTerms: vi.fn(async () => []),
  loadRules: vi.fn(),
  getPersonFlags: vi.fn(async () => ({ gender: "FEMALE", isEsi: false })),
  listCategoryChangeEmployments: vi.fn(),
}));
vi.mock("@/features/employee/repositories/employmentRepository", () => ({ getEmployment: vi.fn() }));
vi.mock("@/features/leave-type/repositories/leaveTypeRepository", () => ({ listActive: vi.fn() }));
vi.mock("@/features/leave-balance/rules/accrual", async (importOriginal) => ({ ...(await importOriginal()), planPosting: vi.fn() }));
vi.mock("@/features/leave-balance/rules/cycles", async (importOriginal) => ({
  ...(await importOriginal()),
  buildSegments: vi.fn(() => []),
  cycleOn: vi.fn(() => ({ start: "2026-01-01", end: "2026-12-31" })),
}));

const { auditService } = await import("@/services/auditService");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const { planPosting } = await import("@/features/leave-balance/rules/accrual");
const { leaveCreditPolicyService } = await import("@/features/leave-balance/services/leaveCreditPolicyService");
const POLICY = { accrualStartDate: "2026-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART" };
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");
const { leaveCreditService } = await import("@/features/leave-balance/services/leaveCreditService");

const hr = () => makeActor({ permissions: ["HR.LEAVE.ADJUST", "HR.LEAVE.PROCESS"] });
const EMPLOYMENT = { id: 41, campus_id: 1, person_id: 77, started_on: "2025-01-01", ended_on: null };
const CL = 7;
const SL = 11;
const writes = () => [ledger.insertEntry, ledger.insertEntryIgnoreDuplicate, auditService.record];

async function expectGuarded(call, wrote) {
  conn = lockConn({ locked: true });
  await expect(call()).rejects.toThrow(LOCKED_TEXT);
  expect(periodReads(conn).length).toBeGreaterThan(0);
  for (const write of writes()) expect(write).not.toHaveBeenCalled();
  vi.clearAllMocks();
  conn = lockConn({ locked: false });
  await call();
  wrote();
}

beforeEach(() => {
  vi.clearAllMocks();
  conn = lockConn();
  leaveCreditPolicyService.getPolicy.mockResolvedValue(POLICY);
  credit.lockEmployment.mockResolvedValue(EMPLOYMENT);
  credit.loadRules.mockResolvedValue({ rules: new Map(), leaveTypes: new Map([[CL, { code: "CL", isActive: true, yearBasis: "COMMON_DATE" }], [SL, { code: "SL", isActive: true, yearBasis: "COMMON_DATE" }]]) });
});

describe("leave ledger: HR rows (refused)", () => {
  it("openingBalance: the balance's date", async () => {
    await expectGuarded(() => leaveLedgerService.openingBalance(hr(), 41, { leaveTypeId: CL, days: "5", effectiveOn: "2026-03-31", note: "Carried from old system" }), () =>
      expect(ledger.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryKind: "OPENING", effectiveOn: "2026-03-31" }), expect.anything()),
    );
  });

  it("adjust: the adjustment's date", async () => {
    await expectGuarded(() => leaveLedgerService.adjust(hr(), 41, { leaveTypeId: CL, days: "-1", effectiveOn: "2026-03-15", note: "Correction of a typo" }), () =>
      expect(ledger.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ entryKind: "ADJUSTMENT" }), expect.anything()),
    );
  });

  it("openingBalances (one employee of the bulk screen / import): the as-on date", async () => {
    leaveCreditPolicyService.getPolicy.mockResolvedValue({ ...POLICY, accrualStartDate: "2026-06-01" }); // an opening balance is dated before the accrual start
    await expectGuarded(() => leaveLedgerService.openingBalances(hr(), 41, { asOn: "2026-03-31", note: "Carried from old system", entries: [{ leaveTypeId: CL, days: "5" }] }), () =>
      expect(ledger.insertEntry).toHaveBeenCalledTimes(1),
    );
  });
});

describe("leave credit run (a batch: deferred, never failed, never written into a locked month)", () => {
  const head = { employmentId: 41, personId: 77, empNo: 1001, fullName: "Anu Thomas", organizationId: 3, departmentId: 30 };
  const entry = (leaveTypeId, effectiveOn) => ({ leaveTypeId, cycleStart: "2026-01-01", entryKind: "CREDIT", days: 10, effectiveOn, creditKey: `M:${effectiveOn}`, note: null });
  const post = () => leaveCreditService.post(hr(), { asOf: "2026-04-15" });

  beforeEach(() => {
    credit.listEmploymentsForRun.mockResolvedValue([head]);
    planPosting.mockReturnValue({ entries: [entry(CL, "2026-03-01"), entry(CL, "2026-02-01"), entry(CL, "2026-04-01"), entry(SL, "2026-02-01")], skipped: [], awaiting: [] });
  });

  it("with March locked: writes February, defers March and every later row of the same type, and reports it without a failure", async () => {
    conn = lockConn({ locked: ["2026-03"] });
    const result = await post();
    const written = ledger.insertEntryIgnoreDuplicate.mock.calls.map(([row]) => [row.leaveTypeId, row.effectiveOn]);
    expect(written).toEqual([
      [CL, "2026-02-01"],
      [SL, "2026-02-01"],
    ]);
    expect(result).toMatchObject({ employees: 1, rows: 2, failed: [], deferred: [{ empNo: 1001, rows: 2, months: ["2026-03"] }] });
    expect(auditService.record.mock.calls[0][0].newValues).toMatchObject({ rows: 2, deferred: 2, deferredMonths: ["2026-03"] });
  });

  it("with every row in a locked month: nothing is written, no audit row, no failure", async () => {
    conn = lockConn({ locked: true });
    const result = await post();
    expect(ledger.insertEntryIgnoreDuplicate).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(result).toMatchObject({ rows: 0, failed: [], deferred: [{ empNo: 1001, rows: 4 }] });
  });

  it("with no month locked: every row is written as before and the result has no deferred list", async () => {
    conn = lockConn({ locked: false });
    const result = await post();
    expect(ledger.insertEntryIgnoreDuplicate).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({ rows: 4, failed: [] });
    expect(result).not.toHaveProperty("deferred");
  });
});
