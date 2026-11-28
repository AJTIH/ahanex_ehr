import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/mysql", () => ({ db: { execute: vi.fn() } }));

const {
  assertMonthOpen,
  assertMonthOpenForEmployee,
  assertRangeOpen,
  assertCampusRangeOpen,
  assertRangeOpenForEmployee,
  assertRangeOpenForEmployment,
  assertRangeOpenForDepartment,
  assertRosterMonthOpen,
  isMonthLockedError,
  throughToday,
} = await import("@/features/payroll/services/payrollLockGuard");
const { lockConn, orgPaidReads, payingReads, periodReads } = await import("./lock-conn.js");

const PERIOD_ROW = { id: 1, campus_id: 1, organization_id: 3, department_id: 30, period_month: "2026-03", status: "LOCKED", started_by: 1, started_at: "2026-04-02 10:00:00", job_state: "DONE", employees_total: 0, employees_done: 0, job_error: null, cancel_requested: 0 };

// A fake connection for the organization form: a period row exists only for the (organization, month) pairs in `locked`.
function fakeConn({ locked = [] } = {}) {
  return {
    execute: vi.fn(async (sql, params) => {
      if (sql.includes("FROM payroll_periods")) {
        if (!sql.includes("FOR SHARE")) throw new Error("The guard must use a locking read (FOR SHARE).");
        const [organizationId, month] = params;
        return [locked.some(([o, m]) => o === organizationId && m === month) ? [{ ...PERIOD_ROW, organization_id: organizationId, period_month: month }] : []];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }),
  };
}

// The Rani example of the design (4.3): one organization (3) with Nursing, ICU and Housekeeping. Rani is in Nursing until 11 Oct 2034 and in ICU from 12 Oct,
// so ICU pays her October and Nursing her September.
const ORG = 3;
const NURSING = 10;
const ICU = 11;
const HOUSEKEEPING = 12;
const RANI_SPANS = [
  { departmentId: NURSING, organizationId: ORG, from: "2034-01-02", to: "2034-10-11" },
  { departmentId: ICU, organizationId: ORG, from: "2034-10-12", to: null },
];
const RANI_PAYS = [[NURSING, "2034-09"], [ICU, "2034-10"]];
const lockOf = (departmentId, month) => ({ departmentId, organizationId: ORG, month });
const rani = (locks) => lockConn({ spans: RANI_SPANS, paying: RANI_PAYS, locks });

describe("assertMonthOpen", () => {
  it("throws the plain message for a locked month", async () => {
    const conn = fakeConn({ locked: [[3, "2026-03"]] });
    await expect(assertMonthOpen(conn, 3, "2026-03-15")).rejects.toThrow("Payroll for March 2026 is running or closed. This cannot change.");
  });

  it("passes for an open month", async () => {
    await expect(assertMonthOpen(fakeConn(), 3, "2026-03-15")).resolves.toBeUndefined();
  });

  it("passes for another organization's locked month", async () => {
    const conn = fakeConn({ locked: [[4, "2026-03"]] });
    await expect(assertMonthOpen(conn, 3, "2026-03-15")).resolves.toBeUndefined();
  });

  it("passes for a date in the month after the locked one", async () => {
    const conn = fakeConn({ locked: [[3, "2026-03"]] });
    await expect(assertMonthOpen(conn, 3, "2026-04-01")).resolves.toBeUndefined();
    await expect(assertMonthOpen(conn, 3, "2026-03-31")).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("assertMonthOpen(organizationId, date) refuses when any department of the organization is Locked", async () => {
    const conn = lockConn({ locks: [lockOf(ICU, "2034-10")] }); // only ICU is Locked
    await expect(assertMonthOpen(conn, ORG, "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
    const [sql, params] = periodReads(conn)[0];
    expect(sql).toMatch(/WHERE organization_id = \?/);
    expect(params).toEqual([ORG, "2034-10", "2034-10"]);
    await expect(assertMonthOpen(conn, 4, "2034-10-05")).resolves.toBeUndefined(); // another organization
    await expect(assertMonthOpen(conn, ORG, "2034-11-01")).resolves.toBeUndefined(); // another month
  });
});

describe("date validation", () => {
  it("refuses a date that is not YYYY-MM-DD instead of passing silently", async () => {
    for (const bad of [undefined, null, "", "2026-03", "15/03/2026", new Date()]) {
      await expect(assertMonthOpen(fakeConn(), 3, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(assertMonthOpenForEmployee(lockConn(), 41, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(assertRangeOpenForDepartment(lockConn(), NURSING, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(assertRosterMonthOpen(lockConn(), NURSING, bad)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
  });

  it("refuses a month that does not exist", async () => {
    await expect(assertRangeOpenForEmployee(lockConn(), 41, "2034-13-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(assertRosterMonthOpen(lockConn(), NURSING, "2034-13-01")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("the per-employee forms follow the paying department of each month", () => {
  it("Rani moved on 12 Oct and ICU is Locked for October: her leave on 5 Oct is refused", async () => {
    const conn = rani([lockOf(ICU, "2034-10")]);
    await expect(assertRangeOpenForEmployment(conn, 500, "2034-10-05", "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
    // The spans are listed over the WHOLE month, not the one day: 5 Oct alone would show only Nursing.
    const [spanSql, spanParams] = conn.execute.mock.calls[0];
    expect(spanSql).toMatch(/e\.employment_id = \?/);
    expect(spanParams).toEqual(["2034-10-01", "2034-10-31", 500, "2034-10-31", "2034-10-01"]);
    // Both departments of the month are read, then ICU is asked whether it pays her October.
    expect(periodReads(conn).map(([, params]) => params)).toEqual([[NURSING, "2034-10", "2034-10"], [ICU, "2034-10", "2034-10"]]);
    expect(payingReads(conn).map(([, params]) => params)).toEqual([[500, "2034-10-01", "2034-10-31", "2034-10-01", ICU]]);
  });

  it("Rani moved on 12 Oct and only Nursing is Locked for October: her leave on 5 Oct is allowed", async () => {
    const conn = rani([lockOf(NURSING, "2034-10")]);
    await expect(assertRangeOpenForEmployment(conn, 500, "2034-10-05", "2034-10-05")).resolves.toBeUndefined();
    expect(payingReads(conn).map(([, params]) => params[4])).toEqual([NURSING]); // asked, and Nursing does not pay her October
  });

  it("Rani in Nursing for all of September with Nursing Locked for September: refused", async () => {
    const conn = rani([lockOf(NURSING, "2034-09")]);
    await expect(assertRangeOpenForEmployee(conn, 41, "2034-09-10", "2034-09-12")).rejects.toThrow("Payroll for September 2034 is running or closed.");
    expect(conn.execute.mock.calls[0][0]).toMatch(/a\.employee_id = \?/);
    expect(conn.execute.mock.calls[0][1]).toEqual(["2034-09-01", "2034-09-30", 41, "2034-09-30", "2034-09-01"]);
    expect(periodReads(conn).map(([, params]) => params)).toEqual([[NURSING, "2034-09", "2034-09"]]); // ICU starts in October: not a candidate
  });

  it("a range over two months refuses naming the month that is locked", async () => {
    const conn = rani([lockOf(ICU, "2034-10")]);
    await expect(assertRangeOpenForEmployee(conn, 41, "2034-09-25", "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed.");
    expect(conn.execute.mock.calls[0][1]).toEqual(["2034-09-01", "2034-10-31", 41, "2034-10-31", "2034-09-01"]);
    expect(periodReads(conn).map(([, params]) => params)).toEqual([[NURSING, "2034-09", "2034-10"], [ICU, "2034-09", "2034-10"]]);
    // Both months Locked by their paying departments: the earlier month is named.
    const both = rani([lockOf(ICU, "2034-10"), lockOf(NURSING, "2034-09")]);
    const error = await assertRangeOpenForEmployee(both, 41, "2034-09-25", "2034-10-05").catch((e) => e);
    expect(error).toMatchObject({ code: "CONFLICT", month: "2034-09" });
    // A row that does not pay its month (Nursing in October) is passed over and the next one is still checked.
    const mixed = rani([lockOf(NURSING, "2034-10"), lockOf(ICU, "2034-10")]);
    await expect(assertRangeOpenForEmployee(mixed, 41, "2034-09-25", "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
    expect(payingReads(mixed).map(([, params]) => params[4])).toEqual([NURSING, ICU]);
  });

  it("a single-date assertMonthOpenForEmployee follows the paying department", async () => {
    const icuLocked = rani([lockOf(ICU, "2034-10")]);
    await expect(assertMonthOpenForEmployee(icuLocked, 41, "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed.");
    expect(icuLocked.execute.mock.calls[0][1]).toEqual(["2034-10-01", "2034-10-31", 41, "2034-10-31", "2034-10-01"]);
    await expect(assertMonthOpenForEmployee(rani([lockOf(NURSING, "2034-10")]), 41, "2034-10-05")).resolves.toBeUndefined();
  });

  it("an employee with no assignment in the months locks nothing, and no payroll row is read", async () => {
    const conn = lockConn({ spans: [], locked: true });
    await expect(assertMonthOpenForEmployee(conn, 41, "2034-10-05")).resolves.toBeUndefined();
    expect(periodReads(conn)).toHaveLength(0);
  });

  it("no row for any candidate department: no paying-department read (the fast path)", async () => {
    const conn = rani([lockOf(HOUSEKEEPING, "2034-10")]);
    await expect(assertRangeOpenForEmployee(conn, 41, "2034-10-05")).resolves.toBeUndefined();
    expect(periodReads(conn)).toHaveLength(2); // Nursing and ICU, once each
    expect(payingReads(conn)).toHaveLength(0);
  });

  it("a department appearing in two spans is read once", async () => {
    const conn = lockConn({
      spans: [
        { departmentId: NURSING, from: "2034-01-02", to: "2034-10-05" },
        { departmentId: ICU, from: "2034-10-06", to: "2034-10-15" },
        { departmentId: NURSING, from: "2034-10-16", to: null },
      ],
      paying: [[NURSING, "2034-10"]],
      locks: [lockOf(NURSING, "2034-10")],
    });
    await expect(assertRangeOpenForEmployee(conn, 41, "2034-10-10")).rejects.toMatchObject({ month: "2034-10" });
    expect(periodReads(conn).map(([, params]) => params[0])).toEqual([NURSING, ICU]);
  });
});

describe("the organization, campus and department forms", () => {
  it("assertRangeOpen reads every month of the range in one locking read and names the locked month", async () => {
    const conn = lockConn({ locked: ["2026-04"] });
    await expect(assertRangeOpen(conn, 3, "2026-03-20", "2026-05-02")).rejects.toThrow("Payroll for April 2026 is running or closed. This cannot change.");
    expect(conn.execute.mock.calls[0][1]).toEqual([3, "2026-03", "2026-05"]);
    await expect(assertRangeOpen(conn, 3, "2026-05-01", "2026-06-30")).resolves.toBeUndefined();
  });

  it("puts a reversed range in order and treats a missing end as the start", async () => {
    const conn = lockConn();
    await assertRangeOpen(conn, 3, "2026-05-02", "2026-03-20");
    await assertRangeOpen(conn, 3, "2026-05-02");
    // The organization's own period reads (the other organizations' reads are checked below).
    expect(periodReads(conn).filter(([sql]) => sql.includes("WHERE organization_id = ?")).map(([, params]) => params)).toEqual([
      [3, "2026-03", "2026-05"],
      [3, "2026-05", "2026-05"],
    ]);
  });

  it("assertRangeOpen(organization) refuses while any department of the organization is Locked", async () => {
    const conn = lockConn({ locks: [lockOf(HOUSEKEEPING, "2034-10")] });
    await expect(assertRangeOpen(conn, ORG, "2034-09-01", "2034-11-30")).rejects.toThrow("Payroll for October 2034 is running or closed.");
    expect(periodReads(conn)[0][0]).toMatch(/WHERE organization_id = \?/);
    await expect(assertRangeOpen(conn, 4, "2034-09-01", "2034-11-30")).resolves.toBeUndefined();
  });

  it("assertCampusRangeOpen checks every organization of the campus", async () => {
    const conn = lockConn({ locked: true });
    await expect(assertCampusRangeOpen(conn, 1, "2026-03-10")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(conn.execute.mock.calls[0][0]).toMatch(/WHERE campus_id = \?/);
  });

  it("assertRangeOpenForDepartment refuses only that department", async () => {
    const conn = lockConn({ locks: [lockOf(NURSING, "2034-10")] });
    await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed.");
    const [sql, params] = periodReads(conn)[0];
    expect(sql).toMatch(/WHERE department_id = \?/);
    expect(params).toEqual([NURSING, "2034-10", "2034-10"]);
    await expect(assertRangeOpenForDepartment(conn, ICU, "2034-10-05")).resolves.toBeUndefined();
    await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-11-05", "2034-08-01")).rejects.toMatchObject({ month: "2034-10" }); // reversed range
    await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-11-01", "2034-12-31")).resolves.toBeUndefined();
    expect(payingReads(conn)).toHaveLength(0); // a department form never asks who pays whom
  });
});

// The calendar is per organization (owner decision 2026-11-26): the Hospital's holiday also changes the days Rani spent in the Hospital before she moved to the
// College, and the College's ICU pays her October.
describe("the organization form follows the calendar of the organization", () => {
  const COLLEGE = 4;
  const COLLEGE_ICU = 40;
  const collegeLock = (departmentId, month) => ({ departmentId, organizationId: COLLEGE, month });

  it("refuses while a department of ANOTHER organization that pays someone who was in this organization is Locked", async () => {
    const conn = lockConn({ locks: [collegeLock(COLLEGE_ICU, "2034-10")], crossPaying: [[COLLEGE_ICU, "2034-10"]] });
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
    // The plain read asks about that department only, in that month, for the day of the holiday: term window, the organization and the days, the paying
    // fragment, then the department.
    const [sql, params] = orgPaidReads(conn)[0];
    expect(sql).toMatch(/a\.organization_id = \? AND a\.effective_from <= \?/);
    expect(params).toEqual(["2034-10-31", "2034-10-01", "2034-10-01", "2034-10-31", "2034-10-01", ORG, "2034-10-05", "2034-10-05", "2034-10-01", "2034-10-31", "2034-10-01", COLLEGE_ICU]);
  });

  it("is open when the Locked department of the other organization pays nobody who was in this organization", async () => {
    const conn = lockConn({ locks: [collegeLock(COLLEGE_ICU, "2034-10")] });
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).resolves.toBeUndefined();
    expect(orgPaidReads(conn)).toHaveLength(1);
  });

  it("makes no plain read when no other organization has a period in the range (the usual case)", async () => {
    const conn = lockConn();
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).resolves.toBeUndefined();
    expect(orgPaidReads(conn)).toHaveLength(0);
    // The locking read of the other organizations' periods stays on the campus index and excludes the organization's own periods.
    const [sql, params] = periodReads(conn).find(([text]) => text.includes("idx_payroll_periods_campus"));
    expect(sql).toMatch(/FORCE INDEX \(idx_payroll_periods_campus\)/);
    expect(sql).toMatch(/organization_id <> \?/);
    expect(sql.trim()).toMatch(/FOR SHARE$/);
    expect(params).toEqual([1, "2034-10", "2034-10", ORG]);
  });

  it("an organization's own Locked department refuses first, without the second check", async () => {
    const conn = lockConn({ locks: [lockOf(HOUSEKEEPING, "2034-10")], crossPaying: [[HOUSEKEEPING, "2034-10"]] });
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10" });
    expect(periodReads(conn)).toHaveLength(1);
    expect(orgPaidReads(conn)).toHaveLength(0);
  });

  it("checks each month of a range with the days of the range inside it, and names the first month that refuses", async () => {
    const conn = lockConn({
      locks: [collegeLock(41, "2034-09"), collegeLock(COLLEGE_ICU, "2034-10"), collegeLock(42, "2034-11")],
      crossPaying: [[COLLEGE_ICU, "2034-10"], [42, "2034-11"]],
    });
    await expect(assertRangeOpen(conn, ORG, "2034-09-25", "2034-11-05")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10" });
    // September (no payer) then October (refuses): November is never read. Days inside each month: 25-30 Sep, then the whole of October.
    // (params 6 and 7 are the last and the first day: the assignment starts by the last day and ends on or after the first.)
    expect(orgPaidReads(conn).map(([, params]) => [params[7], params[6]])).toEqual([["2034-09-25", "2034-09-30"], ["2034-10-01", "2034-10-31"]]);
  });

  it("asks about every department of the other organizations that has a period in the month in one read", async () => {
    const conn = lockConn({ locks: [collegeLock(40, "2034-10"), collegeLock(41, "2034-10"), collegeLock(42, "2034-10")], crossPaying: [[42, "2034-10"]] });
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
    expect(orgPaidReads(conn)).toHaveLength(1);
    expect(orgPaidReads(conn)[0][1].slice(11)).toEqual([40, 41, 42]);
  });

  it("fails closed when there are more other-organization periods than the cap", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({ ...PERIOD_ROW, id: i + 1, organization_id: COLLEGE, department_id: 1000 + i, period_month: "2034-10" }));
    const conn = {
      execute: vi.fn(async (sql) => {
        if (sql.includes("FROM organizations")) return [[{ id: ORG, campus_id: 1 }]];
        if (sql.includes("idx_payroll_periods_campus")) return [rows];
        if (sql.includes("FROM payroll_periods")) return [[]];
        throw new Error(`Unexpected SQL: ${sql}`);
      }),
    };
    await expect(assertRangeOpen(conn, ORG, "2034-10-05")).rejects.toThrow("More than 1000 payroll months of other organizations");
  });

  it("the campus-wide form is unchanged: any department of the campus refuses, with no second read", async () => {
    const conn = lockConn({ locks: [collegeLock(COLLEGE_ICU, "2034-10")] });
    await expect(assertCampusRangeOpen(conn, 1, "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
    expect(orgPaidReads(conn)).toHaveLength(0);
  });
});

describe("the roster form", () => {
  // rosterService passes the month as its first day ('YYYY-MM-01'); any date of the month is taken the same way.
  it("assertRosterMonthOpen allows Housekeeping while Nursing is Locked", async () => {
    const conn = lockConn({ locks: [lockOf(NURSING, "2034-10")] });
    await expect(assertRosterMonthOpen(conn, HOUSEKEEPING, "2034-10-01")).resolves.toBeUndefined();
    const [sql, params] = periodReads(conn)[0];
    // [roster department, the paying fragment's first/last/first, the assignments' department, last, first, month]
    expect(params).toEqual([HOUSEKEEPING, "2034-10-01", "2034-10-31", "2034-10-01", HOUSEKEEPING, "2034-10-31", "2034-10-01", "2034-10"]);
    expect(sql.match(/\?/g)).toHaveLength(params.length); // every ? has its value
    expect(periodReads(conn)).toHaveLength(1); // one statement
    await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toThrow("Payroll for October 2034 is running or closed.");
  });

  it("assertRosterMonthOpen refuses when a person on the roster is paid by a Locked department", async () => {
    // Rani is on Nursing's October roster (5 Oct) and is paid by ICU, which is Locked; Nursing itself is open.
    const conn = lockConn({ locks: [lockOf(ICU, "2034-10")], rosterPayers: [ICU] });
    await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10", payrollLocked: true });
    // The same ICU lock in another month does not touch October.
    await expect(assertRosterMonthOpen(lockConn({ locks: [lockOf(ICU, "2034-11")], rosterPayers: [ICU] }), NURSING, "2034-10-01")).resolves.toBeUndefined();
  });

  it("a save adding Rani's first October entry to Nursing is refused while ICU is Locked", async () => {
    // Rani has no roster entry yet; she is ASSIGNED to Nursing in October (until the 11th) and paid by ICU. The guard runs before the write, so the people
    // are read from the department's assignments in the month, not from roster_entries.
    const conn = lockConn({ locks: [lockOf(ICU, "2034-10")], rosterPayers: [ICU] });
    await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10", payrollLocked: true });
    const [sql] = periodReads(conn)[0];
    expect(sql).toMatch(/FROM employment_assignments a/);
    expect(sql).not.toMatch(/roster_entries/);
    // Only the candidate departments' period rows are locked: a key join on (department_id, period_month), FOR SHARE OF p. The unique key is FORCED: left to
    // itself the optimizer picks a hash join with a full scan of payroll_periods on a small table, and a locking read locks every row it scans.
    expect(sql).toMatch(/STRAIGHT_JOIN payroll_periods p FORCE INDEX \(uk_payroll_periods_dept_month\) ON p\.department_id = d\.department_id AND p\.period_month = \?/);
    expect(sql.trim()).toMatch(/FOR SHARE OF p$/);
  });
});

describe("locking reads and the deferral marker", () => {
  it("every read is FOR SHARE", async () => {
    const conn = rani([lockOf(NURSING, "2034-10")]);
    await assertMonthOpen(conn, ORG, "2034-12-01");
    await assertRangeOpen(conn, ORG, "2034-12-01", "2034-12-31");
    await assertCampusRangeOpen(conn, 1, "2034-12-01");
    await assertRangeOpenForDepartment(conn, ICU, "2034-10-01");
    await assertRangeOpenForEmployment(conn, 500, "2034-10-05");
    await assertRosterMonthOpen(conn, HOUSEKEEPING, "2034-10-01");
    const reads = periodReads(conn);
    expect(reads.length).toBeGreaterThanOrEqual(7);
    for (const [sql] of reads) expect(sql.trim()).toMatch(/FOR SHARE( OF p)?$/); // the roster read locks only its payroll_periods rows
    // The fake itself refuses a payroll_periods read without a locking clause.
    await expect(conn.execute("SELECT id FROM payroll_periods WHERE id = ?", [1])).rejects.toThrow("FOR SHARE");
  });

  it("a department with more than 120 locked months in the range fails closed instead of checking a shortened list", async () => {
    // A fake answering the department read with 121 rows (the repository asks for one more than its cap of 120).
    const rows = Array.from({ length: 121 }, (_, i) => ({ ...PERIOD_ROW, id: i + 1, department_id: NURSING, period_month: `${2030 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}` }));
    const conn = {
      execute: vi.fn(async (sql) => {
        if (sql.includes("FROM payroll_periods") && sql.includes("FOR SHARE")) return [sql.includes("LIMIT 121") ? rows : rows.slice(0, 120)];
        throw new Error(`Unexpected SQL: ${sql}`);
      }),
    };
    await expect(assertRangeOpenForDepartment(conn, NURSING, "2030-01-01", "2040-12-31")).rejects.toThrow("More than 120 payroll months of one department");
    expect(conn.execute.mock.calls[0][0]).toMatch(/LIMIT 121 FOR SHARE$/);
    // 120 rows are still checked as usual (the first one refuses).
    const fine = { execute: vi.fn(async () => [rows.slice(0, 120)]) };
    await expect(assertRangeOpenForDepartment(fine, NURSING, "2030-01-01", "2040-12-31")).rejects.toMatchObject({ code: "CONFLICT", month: "2030-01" });
  });

  it("marks its refusal so a system job can defer the item, and nothing else", async () => {
    const error = await assertRangeOpen(lockConn({ locked: true }), 3, "2026-03-01").catch((e) => e);
    expect(isMonthLockedError(error)).toBe(true);
    expect(error.month).toBe("2026-03");
    expect(isMonthLockedError(new Error("other"))).toBe(false);
    expect(isMonthLockedError(undefined)).toBe(false);
  });

  it("the refusal carries payrollLocked, so a system job (leave credits) defers an employee whose paying department is Locked and still credits one whose department is open", async () => {
    // ICU is Locked for October. Rani (paid by ICU) and Arun (in Housekeeping all year) both get a credit dated 1 Oct, on which Rani was still in Nursing.
    const locks = [lockOf(ICU, "2034-10")];
    const people = [
      { employmentId: 500, conn: rani(locks) },
      { employmentId: 501, conn: lockConn({ spans: [{ departmentId: HOUSEKEEPING, organizationId: ORG, from: "2034-01-02", to: null }], paying: [[HOUSEKEEPING, "2034-10"]], locks }) },
    ];
    const credited = [];
    const deferred = [];
    for (const { employmentId, conn } of people) {
      try {
        await assertRangeOpenForEmployment(conn, employmentId, "2034-10-01");
        credited.push(employmentId);
      } catch (error) {
        if (!isMonthLockedError(error)) throw error; // the same test leaveCreditService makes
        deferred.push([employmentId, error.month]);
      }
    }
    expect(deferred).toEqual([[500, "2034-10"]]);
    expect(credited).toEqual([501]);
  });

  it("throughToday ends an open-ended change today, or on its own date when that is later", () => {
    expect(throughToday("2000-01-01") >= "2026-01-01").toBe(true);
    expect(throughToday("2099-01-01")).toBe("2099-01-01");
    expect(() => throughToday("2026-03")).toThrow();
  });
});
