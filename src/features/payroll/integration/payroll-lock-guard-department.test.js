import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as repo from "@/features/payroll/repositories/payrollPeriodRepository";
import {
  assertMonthOpen,
  assertMonthOpenForEmployee,
  assertRangeOpen,
  assertRangeOpenForDepartment,
  assertRangeOpenForEmployee,
  assertRangeOpenForEmployment,
  assertRosterMonthOpen,
  isMonthLockedError,
} from "@/features/payroll/services/payrollLockGuard";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The payroll lock guard by PAYING department, on MySQL (design-hr-payroll-by-department 4.3, 4.6, 4.11). A fresh organization of the test campus with three
// fresh departments (Nursing, ICU, Housekeeping) and an organization with none of them, in months far from real data. Rani is in Nursing until 11 Oct 2034
// and in ICU from 12 Oct, so ICU pays her October and Nursing her September; Arun is in Housekeeping all year. Every lock is removed in its own test, and
// everything is deleted at the end in foreign-key order.

let CAMPUS;
let USER;
let DESIGNATION;
let SHIFT;
let ORG;
let OTHER_ORG;
let NURSING;
let ICU;
let HOUSEKEEPING;
let OTHER_DEPT; // a department of OTHER_ORG: it pays Devi, who was in ORG until 11 Oct 2034
let NURSING_ROSTER; // Nursing's October 2034 roster period
let RANI; // { id, employmentId }
let ARUN;
let DEVI; // in Housekeeping (ORG) until 11 Oct 2034, in OTHER_DEPT (OTHER_ORG) from 12 Oct: OTHER_DEPT pays her October
const PERSONS = [];
const EMPLOYMENTS = [];
const TERMS = [];
const ROSTER_PERIODS = [];

const department = async (label) =>
  Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("PG").slice(0, 28), unique(label)]))[0].insertId);

// A term (employees.id) and its employment, with its assignments [[departmentId, from, to, organizationId = ORG]] in insertion order.
async function newEmployee(label, assignments) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  PERSONS.push(Number(person.insertId));
  const id = await createTestEmployee({ campusId: CAMPUS, personId: person.insertId, organizationId: ORG, termStart: "2034-01-02" });
  TERMS.push(id);
  const [[row]] = await db.query("SELECT employment_id FROM employees WHERE id = ?", [id]);
  EMPLOYMENTS.push(Number(row.employment_id));
  for (const [departmentId, from, to, organizationId = ORG] of assignments) {
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)",
      [id, organizationId, departmentId, DESIGNATION, from, to],
    );
  }
  return { id, employmentId: Number(row.employment_id) };
}

// One roster entry of a person in a department's roster period -> its id.
async function addEntry(periodId, departmentId, who, date) {
  const [entry] = await db.execute(
    "INSERT INTO roster_entries (campus_id, period_id, employment_id, employee_id, department_id, organization_id, roster_date, slot_no, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
    [CAMPUS, periodId, who.employmentId, who.id, departmentId, ORG, date, SHIFT],
  );
  return Number(entry.insertId);
}

// A DRAFT roster of a department for a month ('YYYY-MM-01') with one entry per [person, date] -> the roster period id.
async function roster(departmentId, monthStart, entries) {
  const [period] = await db.execute("INSERT INTO roster_periods (campus_id, department_id, period_month) VALUES (?, ?, ?)", [CAMPUS, departmentId, monthStart]);
  const periodId = Number(period.insertId);
  ROSTER_PERIODS.push(periodId);
  for (const [who, date] of entries) await addEntry(periodId, departmentId, who, date);
  return periodId;
}

const lock = (departmentId, month, organizationId = ORG) => repo.insertLocked({ campusId: CAMPUS, organizationId, departmentId, month, startedBy: USER }, db);

// Runs `fn` with the given departments Locked for their months ([[departmentId, month, organizationId = ORG]]), then removes the locks.
async function withLocks(locks, fn) {
  const ids = [];
  try {
    for (const [departmentId, month, organizationId] of locks) ids.push(await lock(departmentId, month, organizationId));
    await fn();
  } finally {
    for (const id of ids) await repo.deleteOpenable(id, db);
  }
}

// The guard runs inside a write transaction, as every caller does.
const inTransaction = (fn) => withTransaction((conn) => fn(conn));

beforeAll(async () => {
  CAMPUS = await campusId();
  const [[user]] = await db.query("SELECT id FROM users ORDER BY id LIMIT 1");
  USER = user.id;
  const [[desg]] = await db.query("SELECT id FROM designations ORDER BY id LIMIT 1");
  DESIGNATION = Number(desg.id);
  const organization = async (label) => Number((await db.execute("INSERT INTO organizations (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, unique("PLG"), label]))[0].insertId);
  ORG = await organization("Payroll guard test");
  OTHER_ORG = await organization("Payroll guard test (other)");
  NURSING = await department("Nursing");
  ICU = await department("ICU");
  HOUSEKEEPING = await department("Housekeeping");
  OTHER_DEPT = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [OTHER_ORG, unique("PG").slice(0, 28), unique("Other ward")]))[0].insertId);
  SHIFT = Number((await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '09:00', '17:00')", [CAMPUS, unique("PG").slice(0, 18), unique("Payroll guard shift")]))[0].insertId);
  RANI = await newEmployee("Rani", [[NURSING, "2034-01-02", "2034-10-11"], [ICU, "2034-10-12", null]]);
  ARUN = await newEmployee("Arun", [[HOUSEKEEPING, "2034-01-02", null]]);
  DEVI = await newEmployee("Devi", [[HOUSEKEEPING, "2034-01-02", "2034-10-11"], [OTHER_DEPT, "2034-10-12", null, OTHER_ORG]]);
  NURSING_ROSTER = await roster(NURSING, "2034-10-01", []); // Nursing's October roster starts with no entry for Rani (a test adds one and removes it)
  await roster(HOUSEKEEPING, "2034-10-01", [[ARUN, "2034-10-05"]]);
}, 60_000);

afterAll(async () => {
  try {
    const departments = [NURSING, ICU, HOUSEKEEPING, OTHER_DEPT].filter(Boolean);
    if (departments.length > 0) {
      // A period a failed test left behind (with its lines), then any history of these departments.
      const [left] = await db.query("SELECT id FROM payroll_periods WHERE department_id IN (?)", [departments]);
      for (const row of left) await repo.deleteOpenable(Number(row.id), db);
      await db.query("DELETE FROM payroll_period_events WHERE department_id IN (?)", [departments]);
    }
    if (ROSTER_PERIODS.length > 0) {
      await db.query("DELETE FROM roster_entries WHERE period_id IN (?)", [ROSTER_PERIODS]);
      await db.query("DELETE FROM roster_periods WHERE id IN (?)", [ROSTER_PERIODS]);
    }
    if (SHIFT) await db.execute("DELETE FROM shifts WHERE id = ?", [SHIFT]);
    if (TERMS.length > 0) {
      await db.query("DELETE FROM employment_assignments WHERE employee_id IN (?)", [TERMS]);
      await db.query("DELETE FROM employees WHERE id IN (?)", [TERMS]);
    }
    if (EMPLOYMENTS.length > 0) await db.query("DELETE FROM employments WHERE id IN (?)", [EMPLOYMENTS]);
    if (PERSONS.length > 0) await db.query("DELETE FROM persons WHERE id IN (?)", [PERSONS]);
    if (departments.length > 0) await db.query("DELETE FROM departments WHERE id IN (?)", [departments]);
    const organizations = [ORG, OTHER_ORG].filter(Boolean);
    if (organizations.length > 0) await db.query("DELETE FROM organizations WHERE id IN (?)", [organizations]);
  } finally {
    await closePool();
  }
}, 60_000);

describe("the per-employee forms follow the paying department (MySQL)", () => {
  it("Rani moved on 12 Oct and ICU is Locked for October: her leave on 5 Oct is refused", async () => {
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForEmployment(conn, RANI.employmentId, "2034-10-05", "2034-10-05")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-10-05", "2034-10-05")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10" });
      }),
    );
  });

  it("Rani moved on 12 Oct and only Nursing is Locked for October: her leave on 5 Oct is allowed", async () => {
    await withLocks([[NURSING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForEmployment(conn, RANI.employmentId, "2034-10-05", "2034-10-05")).resolves.toBeUndefined();
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-10-05")).resolves.toBeUndefined();
      }),
    );
  });

  it("Rani in Nursing for all of September with Nursing Locked for September: refused", async () => {
    await withLocks([[NURSING, "2034-09"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-09-10", "2034-09-12")).rejects.toThrow("Payroll for September 2034 is running or closed.");
        // ICU's October and Nursing's September are different rows: an October date of Rani's is open.
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-10-05")).resolves.toBeUndefined();
      }),
    );
  });

  it("a range over two months refuses naming the month that is locked", async () => {
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-09-25", "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-09-01", "2034-09-30")).resolves.toBeUndefined(); // September alone is open
      }),
    );
    await withLocks([[NURSING, "2034-09"], [ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForEmployee(conn, RANI.id, "2034-09-25", "2034-10-05")).rejects.toMatchObject({ month: "2034-09" }); // the earlier month
      }),
    );
  });

  it("a single-date assertMonthOpenForEmployee follows the paying department", async () => {
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertMonthOpenForEmployee(conn, RANI.id, "2034-10-01")).rejects.toThrow("Payroll for October 2034"); // 1 Oct: still in Nursing, paid by ICU
        await expect(assertMonthOpenForEmployee(conn, ARUN.id, "2034-10-01")).resolves.toBeUndefined();
      }),
    );
    await withLocks([[NURSING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertMonthOpenForEmployee(conn, RANI.id, "2034-10-01")).resolves.toBeUndefined();
      }),
    );
  });
});

describe("the organization and department forms (MySQL)", () => {
  it("assertRangeOpen(organization) refuses while any department of the organization is Locked", async () => {
    await withLocks([[HOUSEKEEPING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpen(conn, ORG, "2034-09-01", "2034-11-30")).rejects.toMatchObject({ month: "2034-10" });
        await expect(assertRangeOpen(conn, OTHER_ORG, "2034-09-01", "2034-11-30")).resolves.toBeUndefined();
      }),
    );
  });

  it("assertMonthOpen(organizationId, date) refuses when any department of the organization is Locked", async () => {
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertMonthOpen(conn, ORG, "2034-10-20")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
        await expect(assertMonthOpen(conn, ORG, "2034-11-01")).resolves.toBeUndefined();
        await expect(assertMonthOpen(conn, OTHER_ORG, "2034-10-20")).resolves.toBeUndefined();
      }),
    );
  });

  it("assertRangeOpenForDepartment refuses only that department", async () => {
    await withLocks([[NURSING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
        await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-08-01", "2034-12-31")).rejects.toMatchObject({ month: "2034-10" });
        await expect(assertRangeOpenForDepartment(conn, ICU, "2034-10-05")).resolves.toBeUndefined();
        await expect(assertRangeOpenForDepartment(conn, HOUSEKEEPING, "2034-10-05")).resolves.toBeUndefined();
        await expect(assertRangeOpenForDepartment(conn, NURSING, "2034-11-01", "2034-11-30")).resolves.toBeUndefined();
      }),
    );
  });
});

describe("the roster form (MySQL)", () => {
  it("assertRosterMonthOpen allows Housekeeping while Nursing is Locked", async () => {
    await withLocks([[NURSING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRosterMonthOpen(conn, HOUSEKEEPING, "2034-10-01")).resolves.toBeUndefined();
        await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toThrow("Payroll for October 2034 is running or closed.");
        await expect(assertRosterMonthOpen(conn, NURSING, "2034-11-01")).resolves.toBeUndefined(); // another month
      }),
    );
  });

  it("assertRosterMonthOpen refuses when a person on the roster is paid by a Locked department", async () => {
    // Nursing's October roster has Rani on 5 Oct; ICU pays her October and is Locked; Nursing itself is open.
    const entry = await addEntry(NURSING_ROSTER, NURSING, RANI, "2034-10-05");
    try {
      await withLocks([[ICU, "2034-10"]], () =>
        inTransaction(async (conn) => {
          await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10", payrollLocked: true });
          await expect(assertRosterMonthOpen(conn, HOUSEKEEPING, "2034-10-01")).resolves.toBeUndefined(); // Arun is paid by Housekeeping
        }),
      );
    } finally {
      await db.execute("DELETE FROM roster_entries WHERE id = ?", [entry]);
    }
  });

  it("a save adding Rani's first October entry to Nursing is refused while ICU is Locked", async () => {
    // Rani is assigned to Nursing until 11 Oct and to ICU from 12 Oct, so ICU pays her October. She has NO roster entry yet: the guard runs before the save
    // writes her first entry, so it must find her through her Nursing assignment, not through roster_entries.
    const [[none]] = await db.query("SELECT COUNT(*) AS n FROM roster_entries WHERE employee_id = ?", [RANI.id]);
    expect(Number(none.n)).toBe(0);
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).rejects.toThrow("Payroll for October 2034 is running or closed. This cannot change.");
      }),
    );
    // ICU's lock in another month leaves Nursing's October open.
    await withLocks([[ICU, "2034-11"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRosterMonthOpen(conn, NURSING, "2034-10-01")).resolves.toBeUndefined();
      }),
    );
  });

  it("the roster read is one statement and a locking one", async () => {
    await withLocks([[ICU, "2034-10"]], () =>
      inTransaction(async (conn) => {
        const seen = [];
        const spy = { execute: (sql, params) => (seen.push([sql.trim(), params.length, (sql.match(/\?/g) ?? []).length]), conn.execute(sql, params)) };
        expect(await repo.findRosterMonthPeriodForShare(NURSING, "2034-10", spy)).toMatchObject({ departmentId: ICU, month: "2034-10" });
        expect(seen).toHaveLength(1);
        expect(seen[0][0]).toMatch(/FOR SHARE OF p$/);
        expect(seen[0][1]).toBe(seen[0][2]); // every ? has its value
      }),
    );
  });

  it("the roster read locks only the candidate departments' period rows, not the whole month", async () => {
    // Housekeeping and ICU are both Locked for October. Nursing's roster read (candidates: Nursing, and ICU which pays Rani) must leave Housekeeping's row
    // free: another connection can still take it FOR UPDATE NOWAIT while the read's transaction is open. ICU's row is share-locked, so NOWAIT fails on it.
    await withLocks([[ICU, "2034-10"], [HOUSEKEEPING, "2034-10"]], async () => {
      const housekeeping = await repo.findPeriod(HOUSEKEEPING, "2034-10", db);
      const icu = await repo.findPeriod(ICU, "2034-10", db);
      await inTransaction(async (conn) => {
        expect(await repo.findRosterMonthPeriodForShare(NURSING, "2034-10", conn)).toMatchObject({ departmentId: ICU });
        const other = await db.getConnection();
        try {
          await other.beginTransaction();
          await expect(other.execute("SELECT id FROM payroll_periods WHERE id = ? FOR UPDATE NOWAIT", [housekeeping.id])).resolves.toBeDefined();
          await expect(other.execute("SELECT id FROM payroll_periods WHERE id = ? FOR UPDATE NOWAIT", [icu.id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
        } finally {
          await other.rollback();
          other.release();
        }
      });
    });
  });
});

describe("the paying-department read (MySQL)", () => {
  it("isPayingDepartmentOf names the department of the last employed day of the month, by term or by employment", async () => {
    await inTransaction(async (conn) => {
      expect(await repo.isPayingDepartmentOf({ employeeId: RANI.id }, ICU, "2034-10", conn)).toBe(true);
      expect(await repo.isPayingDepartmentOf({ employeeId: RANI.id }, NURSING, "2034-10", conn)).toBe(false);
      expect(await repo.isPayingDepartmentOf({ employmentId: RANI.employmentId }, NURSING, "2034-09", conn)).toBe(true);
      expect(await repo.isPayingDepartmentOf({ employmentId: RANI.employmentId }, ICU, "2034-09", conn)).toBe(false);
      expect(await repo.isPayingDepartmentOf({ employeeId: ARUN.id }, HOUSEKEEPING, "2034-10", conn)).toBe(true);
      expect(await repo.isPayingDepartmentOf({ employeeId: RANI.id }, NURSING, "2033-12", conn)).toBe(false); // before any assignment
    });
  });
});

// The calendar is per organization (owner decision 2026-11-26): Devi was in ORG (Housekeeping) until 11 Oct 2034 and is in OTHER_ORG's department from 12 Oct, so
// OTHER_DEPT pays her October but her 1-11 Oct days are read with ORG's holidays. A holiday of ORG on those days is therefore closed while OTHER_DEPT is Locked.
describe("an organization's calendar follows the people it shares with other organizations (MySQL)", () => {
  it("a holiday of ORG on a day Devi was in ORG is refused while OTHER_DEPT, which pays her October, is Locked", async () => {
    await withLocks([[OTHER_DEPT, "2034-10", OTHER_ORG]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpen(conn, ORG, "2034-10-05")).rejects.toMatchObject({ code: "CONFLICT", month: "2034-10" });
        await expect(assertRangeOpen(conn, ORG, "2034-09-25", "2034-10-05")).rejects.toMatchObject({ month: "2034-10" });
      }),
    );
  });

  it("is allowed on a day no one OTHER_DEPT pays was in ORG (20 Oct), in a month it has no period (November), and when another department of OTHER_ORG is the one Locked", async () => {
    await withLocks([[OTHER_DEPT, "2034-10", OTHER_ORG]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpen(conn, ORG, "2034-10-20")).resolves.toBeUndefined(); // Devi is in OTHER_ORG on 20 Oct
        await expect(assertRangeOpen(conn, ORG, "2034-11-05")).resolves.toBeUndefined();
        await expect(assertRangeOpen(conn, ORG, "2034-09-01", "2034-09-30")).resolves.toBeUndefined();
      }),
    );
    const spare = Number((await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [OTHER_ORG, unique("PG").slice(0, 28), unique("Spare ward")]))[0].insertId);
    try {
      await withLocks([[spare, "2034-10", OTHER_ORG]], () =>
        inTransaction(async (conn) => {
          await expect(assertRangeOpen(conn, ORG, "2034-10-05")).resolves.toBeUndefined(); // the spare ward pays nobody who was in ORG
        }),
      );
    } finally {
      await db.query("DELETE FROM payroll_period_events WHERE department_id = ?", [spare]);
      await db.query("DELETE FROM departments WHERE id = ?", [spare]);
    }
  });

  it("the other organization's own calendar is not affected by ORG's departments being Locked for people only paid by ORG", async () => {
    await withLocks([[HOUSEKEEPING, "2034-10"]], () =>
      inTransaction(async (conn) => {
        await expect(assertRangeOpen(conn, OTHER_ORG, "2034-10-20")).resolves.toBeUndefined(); // nobody of ORG's Housekeeping was in OTHER_ORG on 20 Oct
      }),
    );
  });

  it("the locking read of the other organizations' periods stays on idx_payroll_periods_campus and is a plain list of rows", async () => {
    await withLocks([[OTHER_DEPT, "2034-10", OTHER_ORG]], () =>
      inTransaction(async (conn) => {
        const periods = await repo.listOtherOrganizationPeriodsInRangeForShare(ORG, "2034-09", "2034-11", conn);
        expect(periods.map((p) => [p.departmentId, p.month])).toEqual([[OTHER_DEPT, "2034-10"]]);
        expect(await repo.isAnyDepartmentPayingOrganizationDays([OTHER_DEPT], ORG, "2034-10", "2034-10-01", "2034-10-11", conn)).toBe(true);
        expect(await repo.isAnyDepartmentPayingOrganizationDays([OTHER_DEPT], ORG, "2034-10", "2034-10-12", "2034-10-31", conn)).toBe(false);
        expect(await repo.isAnyDepartmentPayingOrganizationDays([], ORG, "2034-10", "2034-10-01", "2034-10-11", conn)).toBe(false);
      }),
    );
  });
});

describe("system jobs defer per paying department (MySQL)", () => {
  it("the refusal carries payrollLocked, so a system job (leave credits) defers an employee whose paying department is Locked and still credits one whose department is open", async () => {
    // ICU is Locked for October. A credit dated 1 Oct for Rani (on 1 Oct still in Nursing, but paid by ICU) and for Arun (Housekeeping), each in its own
    // transaction, as leaveCreditService does.
    await withLocks([[ICU, "2034-10"]], async () => {
      const credited = [];
      const deferred = [];
      for (const person of [RANI, ARUN]) {
        try {
          await inTransaction((conn) => assertRangeOpenForEmployment(conn, person.employmentId, "2034-10-01"));
          credited.push(person.employmentId);
        } catch (error) {
          if (!isMonthLockedError(error)) throw error;
          deferred.push([person.employmentId, error.month]);
        }
      }
      expect(deferred).toEqual([[RANI.employmentId, "2034-10"]]);
      expect(credited).toEqual([ARUN.employmentId]);
    });
  });
});
