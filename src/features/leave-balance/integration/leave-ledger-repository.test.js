import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as ledger from "@/features/leave-balance/repositories/leaveLedgerRepository";
import * as credit from "@/features/leave-balance/repositories/leaveCreditRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

let CAMPUS;
let ORG;
let DESIGNATION;
let CATEGORY_A;
let CATEGORY_B;
let TYPE_1;
let TYPE_2;
let counter = 0;

const ALL = { all: true, organizationIds: [], departmentIds: [], self: false };
const inDepartments = (...ids) => ({ all: false, organizationIds: [], departmentIds: ids, self: false });
const ACCRUAL_START = "2027-01-01";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [categories] = await db.query("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [CATEGORY_A, CATEGORY_B] = categories.map((c) => Number(c.id));
  const [types] = await db.query("SELECT id FROM leave_types WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [TYPE_1, TYPE_2] = types.map((t) => Number(t.id));
  const [designation] = await db.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LB").slice(0, 28), unique("Leave designation")]);
  DESIGNATION = Number(designation.insertId);
});
afterAll(closePool);

async function newDepartment() {
  const [r] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, unique("LB").slice(0, 28), unique("Leave dept")]);
  return Number(r.insertId);
}

// An employment with its terms (oldest first as given, but inserted LATEST FIRST so the repository must order by term_start).
// terms: [{ start, categoryId }]; the last one is the live term (ACTIVE, or LEFT when the employment ended); earlier ones are CLOSED.
async function newEmployment({ startedOn = "2025-01-01", endedOn = null, terms, departmentId = null }) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Leave person")]);
  const personId = Number(person.insertId);
  const [employment] = await db.execute(
    "INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason) VALUES (?, ?, ?, ?, ?, ?)",
    [CAMPUS, personId, nextEmployeeNo() + 10_000_000_000, startedOn, endedOn, endedOn ? "OTHER" : null],
  );
  const employmentId = Number(employment.insertId);
  const list = terms ?? [{ start: startedOn, categoryId: CATEGORY_A }];
  const numbers = list.map(() => nextEmployeeNo());
  const termIds = new Array(list.length);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const last = i === list.length - 1;
    const status = !last ? "CLOSED" : endedOn ? "LEFT" : "ACTIVE";
    const [term] = await db.execute(
      `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status, left_on, closed_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [CAMPUS, personId, employmentId, list[i].categoryId, ORG, numbers[i], list[i].start, status, status === "LEFT" ? endedOn : null, status === "CLOSED" ? "RENEWED" : null],
    );
    termIds[i] = Number(term.insertId);
  }
  if (departmentId) {
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, ?)",
      [termIds[list.length - 1], ORG, departmentId, DESIGNATION, list[list.length - 1].start],
    );
  }
  return { employmentId, personId, empNo: numbers[list.length - 1], termIds };
}

const entry = (employmentId, patch = {}) => ({
  campusId: CAMPUS,
  employmentId,
  leaveTypeId: TYPE_1,
  cycleStart: "2027-01-01",
  entryKind: "CREDIT",
  days: 10,
  effectiveOn: "2027-01-01",
  creditKey: `M:2027-01-01:${++counter}`,
  note: null,
  createdBy: null,
  ...patch,
});

describe("leaveLedgerRepository on MySQL", () => {
  it("inserts an entry and reads it back with days in tenths, dates as text and a null key as null", async () => {
    const { employmentId } = await newEmployment({});
    const id = await ledger.insertEntry(entry(employmentId, { days: 125, entryKind: "ADJUSTMENT", creditKey: null, note: "opening correction" }));
    expect(typeof id).toBe("number");
    const rows = await ledger.listForEmployment(employmentId, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, employmentId, leaveTypeId: TYPE_1, entryKind: "ADJUSTMENT", days: 125, effectiveOn: "2027-01-01", cycleStart: "2027-01-01", creditKey: null, note: "opening correction", createdBy: null });
    expect(rows[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect((await db.query("SELECT days FROM leave_balance_entries WHERE id = ?", [id]))[0][0].days).toBe("12.5");
  });

  it("stores a negative entry as signed tenths", async () => {
    const { employmentId } = await newEmployment({});
    await ledger.insertEntry(entry(employmentId, { entryKind: "LAPSE", days: -35, creditKey: "L:2027-01-01" }));
    expect((await ledger.listForEmployment(employmentId, {}))[0].days).toBe(-35);
  });

  it("refuses a non-integer days value before it reaches the database", async () => {
    const { employmentId } = await newEmployment({});
    await expect(ledger.insertEntry(entry(employmentId, { days: 1.5 }))).rejects.toThrow(/tenths/);
  });

  it("insertEntry throws ER_DUP_ENTRY for the same employment, type, kind and key", async () => {
    const { employmentId } = await newEmployment({});
    const e = entry(employmentId);
    await ledger.insertEntry(e);
    await expect(ledger.insertEntry(e)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("insertEntryIgnoreDuplicate returns true, then false for the same key", async () => {
    const { employmentId } = await newEmployment({});
    const e = entry(employmentId);
    expect(await ledger.insertEntryIgnoreDuplicate(e)).toBe(true);
    expect(await ledger.insertEntryIgnoreDuplicate(e)).toBe(false);
    expect(await ledger.countForEmployment(employmentId, {})).toBe(1);
  });

  it("a duplicate inside a transaction does not abort it: later rows of the same transaction still commit", async () => {
    const { employmentId } = await newEmployment({});
    const e = entry(employmentId);
    await ledger.insertEntry(e);
    await withTransaction(async (conn) => {
      expect(await ledger.insertEntryIgnoreDuplicate(e, conn)).toBe(false);
      expect(await ledger.insertEntryIgnoreDuplicate(entry(employmentId, { creditKey: "M:2027-01-01:next" }), conn)).toBe(true);
    });
    expect(await ledger.countForEmployment(employmentId, {})).toBe(2);
  });

  it("insertEntryIgnoreDuplicate does not hide other failures (a zero-day row is refused by the CHECK)", async () => {
    const { employmentId } = await newEmployment({});
    await expect(ledger.insertEntryIgnoreDuplicate(entry(employmentId, { days: 0 }))).rejects.toBeTruthy();
    expect(await ledger.countForEmployment(employmentId, {})).toBe(0);
  });

  it("lists newest first, filters by leave type, counts and pages", async () => {
    const { employmentId } = await newEmployment({});
    await ledger.insertEntry(entry(employmentId, { effectiveOn: "2027-01-01", creditKey: "a" }));
    await ledger.insertEntry(entry(employmentId, { effectiveOn: "2027-03-01", creditKey: "b" }));
    await ledger.insertEntry(entry(employmentId, { effectiveOn: "2027-02-01", creditKey: "c", leaveTypeId: TYPE_2 }));
    expect((await ledger.listForEmployment(employmentId, {})).map((r) => r.effectiveOn)).toEqual(["2027-03-01", "2027-02-01", "2027-01-01"]);
    expect((await ledger.listForEmployment(employmentId, { leaveTypeId: TYPE_2 })).map((r) => r.creditKey)).toEqual(["c"]);
    expect(await ledger.countForEmployment(employmentId, {})).toBe(3);
    expect(await ledger.countForEmployment(employmentId, { leaveTypeId: TYPE_1 })).toBe(2);
    expect((await ledger.listForEmployment(employmentId, { limit: 1, offset: 1 })).map((r) => r.effectiveOn)).toEqual(["2027-02-01"]);
  });

  it("sumsByType sums credits and a negative adjustment per employment and leave type, in tenths", async () => {
    const one1 = await newEmployment({});
    const two = await newEmployment({});
    await ledger.insertEntry(entry(one1.employmentId, { days: 100, creditKey: "y1" }));
    await ledger.insertEntry(entry(one1.employmentId, { days: 15, creditKey: "y2" }));
    await ledger.insertEntry(entry(one1.employmentId, { entryKind: "ADJUSTMENT", days: -25, creditKey: null, note: "correction" }));
    await ledger.insertEntry(entry(one1.employmentId, { leaveTypeId: TYPE_2, days: 5, creditKey: "y3" }));
    await ledger.insertEntry(entry(two.employmentId, { days: 60, creditKey: "y4" }));
    const sums = await ledger.sumsByType([one1.employmentId, two.employmentId]);
    expect(sums.get(`${one1.employmentId}:${TYPE_1}`)).toBe(90);
    expect(sums.get(`${one1.employmentId}:${TYPE_2}`)).toBe(5);
    expect(sums.get(`${two.employmentId}:${TYPE_1}`)).toBe(60);
    expect(sums.has(`${two.employmentId}:${TYPE_2}`)).toBe(false);
    expect((await ledger.sumsByType([])).size).toBe(0);
  });

  it("listAllForEmployment returns exactly the shape planPosting reads (integer tenths, ISO text, null keys)", async () => {
    const { employmentId } = await newEmployment({});
    await ledger.insertEntry(entry(employmentId, { days: 15, creditKey: "M:2027-01-01:1" }));
    await ledger.insertEntry(entry(employmentId, { entryKind: "ADJUSTMENT", days: -5, creditKey: null, cycleStart: null, effectiveOn: "2027-02-10", note: "x" }));
    const rows = await ledger.listAllForEmployment(employmentId);
    expect(rows).toEqual([
      { leaveTypeId: TYPE_1, entryKind: "CREDIT", creditKey: "M:2027-01-01:1", days: 15, effectiveOn: "2027-01-01", cycleStart: "2027-01-01" },
      { leaveTypeId: TYPE_1, entryKind: "ADJUSTMENT", creditKey: null, days: -5, effectiveOn: "2027-02-10", cycleStart: null },
    ]);
    for (const r of rows) {
      expect(Number.isSafeInteger(r.days)).toBe(true);
      expect(r.effectiveOn).toMatch(ISO);
    }
  });
});

describe("leaveCreditRepository on MySQL", () => {
  it("lockEmployment returns the employment with dates as text and holds the lock; null when missing", async () => {
    const { employmentId, personId } = await newEmployment({ startedOn: "2026-03-05", endedOn: "2026-11-30", terms: [{ start: "2026-03-05", categoryId: CATEGORY_A }] });
    expect(await withTransaction((conn) => credit.lockEmployment(999_999_999_999, conn))).toBeNull();
    await withTransaction(async (conn) => {
      const row = await credit.lockEmployment(employmentId, conn);
      expect(row).toEqual({ id: employmentId, campus_id: CAMPUS, person_id: personId, started_on: "2026-03-05", ended_on: "2026-11-30" });
      expect(row).not.toHaveProperty("emp_id");
      await expect(db.execute("SELECT id FROM employments WHERE id = ? FOR UPDATE NOWAIT", [employmentId])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
    const open = await newEmployment({});
    expect((await withTransaction((conn) => credit.lockEmployment(open.employmentId, conn))).ended_on).toBeNull();
  });

  it("listTerms returns every term (all statuses) ascending by term_start, whatever the insert order", async () => {
    const { employmentId } = await newEmployment({
      startedOn: "2024-01-01",
      endedOn: "2026-06-30",
      terms: [
        { start: "2024-01-01", categoryId: CATEGORY_A },
        { start: "2025-01-01", categoryId: CATEGORY_B },
        { start: "2026-01-01", categoryId: CATEGORY_A },
      ],
    });
    expect(await credit.listTerms(employmentId)).toEqual([
      { startOn: "2024-01-01", categoryId: CATEGORY_A },
      { startOn: "2025-01-01", categoryId: CATEGORY_B },
      { startOn: "2026-01-01", categoryId: CATEGORY_A },
    ]);
  });

  it("listEmploymentsForRun honours a department scope and excludes an employment that ended before the accrual start", async () => {
    const d1 = await newDepartment();
    const d2 = await newDepartment();
    const live = await newEmployment({ departmentId: d1 });
    const endedOnStart = await newEmployment({ endedOn: ACCRUAL_START, departmentId: d1 });
    const endedBefore = await newEmployment({ endedOn: "2026-12-31", departmentId: d1 });
    const other = await newEmployment({ departmentId: d2 });
    const filters = { accrualStartDate: ACCRUAL_START };

    const inD1 = await credit.listEmploymentsForRun(CAMPUS, { scope: inDepartments(d1), user: null, filters, limit: 100 });
    expect(inD1.map((r) => r.employmentId).sort()).toEqual([live.employmentId, endedOnStart.employmentId].sort());
    expect(inD1.find((r) => r.employmentId === live.employmentId)).toMatchObject({ personId: live.personId, empNo: live.empNo, organizationId: ORG, departmentId: d1 });
    expect(typeof inD1[0].fullName).toBe("string");
    expect(inD1[0]).not.toHaveProperty("empId");
    expect(inD1.map((r) => r.employmentId)).not.toContain(endedBefore.employmentId);
    expect(inD1.map((r) => r.employmentId)).not.toContain(other.employmentId);

    const everything = await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters: { ...filters, departmentId: d2 }, limit: 100 });
    expect(everything.map((r) => r.employmentId)).toEqual([other.employmentId]);
    expect(await credit.listEmploymentsForRun(CAMPUS, { scope: inDepartments(), user: null, filters, limit: 100 })).toEqual([]);
  });

  it("listEmploymentsForRun returns one row per employment with the latest term's Emp No, ordered by Emp No, and honours filters and the limit", async () => {
    const d = await newDepartment();
    const renewed = await newEmployment({
      departmentId: d,
      terms: [
        { start: "2025-01-01", categoryId: CATEGORY_A },
        { start: "2026-01-01", categoryId: CATEGORY_B },
      ],
    });
    const second = await newEmployment({ departmentId: d, terms: [{ start: "2025-06-01", categoryId: CATEGORY_A }] });
    const filters = { accrualStartDate: ACCRUAL_START, departmentId: d };
    const rows = await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters, limit: 100 });
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.employmentId === renewed.employmentId).empNo).toBe(renewed.empNo);
    expect(rows.map((r) => r.empNo)).toEqual([...rows.map((r) => r.empNo)].sort((a, b) => a - b));

    expect((await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters, limit: 1 })).length).toBe(1);
    const byCategory = await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters: { ...filters, employmentCategoryId: CATEGORY_B }, limit: 100 });
    expect(byCategory.map((r) => r.employmentId)).toEqual([renewed.employmentId]);
    const byEmployment = await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters: { ...filters, employmentId: second.employmentId, organizationId: ORG }, limit: 100 });
    expect(byEmployment.map((r) => r.employmentId)).toEqual([second.employmentId]);
  });

  it("listEmploymentsForRun uses the CURRENT assignment only", async () => {
    const before = await newDepartment();
    const after = await newDepartment();
    const { employmentId, termIds } = await newEmployment({ departmentId: before });
    await db.execute("UPDATE employment_assignments SET effective_to = '2026-06-30' WHERE employee_id = ?", [termIds[0]]);
    await db.execute(
      "INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from) VALUES (?, ?, ?, ?, '2026-07-01')",
      [termIds[0], ORG, after, DESIGNATION],
    );
    const filters = { accrualStartDate: ACCRUAL_START };
    expect(await credit.listEmploymentsForRun(CAMPUS, { scope: inDepartments(before), user: null, filters, limit: 10 })).toEqual([]);
    const rows = await credit.listEmploymentsForRun(CAMPUS, { scope: inDepartments(after), user: null, filters, limit: 10 });
    expect(rows.map((r) => r.employmentId)).toEqual([employmentId]);
  });

  it("loadRules shapes the leave types and category rules for planPosting", async () => {
    const code = unique("R").slice(0, 10);
    const [t] = await db.execute("INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'FEMALE', 1, 0, 'SERVICE_YEAR')", [CAMPUS, code, unique("Rules type")]);
    const typeId = Number(t.insertId);
    await db.execute(
      "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 7.5, 'MONTHLY', 6, 30.0, 1, 1)",
      [typeId, CATEGORY_A],
    );
    await db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode) VALUES (?, ?, 12, 'YEARLY')", [typeId, CATEGORY_B]);

    const { rules, leaveTypes } = await credit.loadRules(CAMPUS);
    expect(leaveTypes).toBeInstanceOf(Map);
    expect(leaveTypes.get(typeId)).toEqual({ code, isActive: false, yearBasis: "SERVICE_YEAR", genderRestriction: "FEMALE", doctorsOnly: true });
    expect(rules.get(CATEGORY_A).get(typeId)).toEqual({ daysPerYear: 7.5, creditMode: "MONTHLY", minServiceMonths: 6, maxBalance: 30, lapsesAtYearEnd: true, excludesEsi: true });
    expect(rules.get(CATEGORY_B).get(typeId)).toEqual({ daysPerYear: 12, creditMode: "YEARLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false });
  });

  it("getPersonFlags reads gender and the ESI flag, with null / false when there is no row", async () => {
    const [p1] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Flags none")]);
    expect(await credit.getPersonFlags(Number(p1.insertId))).toEqual({ gender: null, isEsi: false });

    const [p2] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Flags set")]);
    const personId = Number(p2.insertId);
    await db.execute("INSERT INTO person_profiles (person_id, gender) VALUES (?, 'FEMALE')", [personId]);
    await db.execute("INSERT INTO person_statutory (person_id, esi_status) VALUES (?, 1)", [personId]);
    expect(await credit.getPersonFlags(personId)).toEqual({ gender: "FEMALE", isEsi: true });

    const [p3] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Flags off")]);
    await db.execute("INSERT INTO person_statutory (person_id, esi_status) VALUES (?, 0)", [Number(p3.insertId)]);
    expect(await credit.getPersonFlags(Number(p3.insertId))).toEqual({ gender: null, isEsi: false });
  });

  it("getPersonIsDoctor is true only for a profile marked as a doctor (false with no profile row)", async () => {
    const [p1] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Doctor none")]);
    expect(await credit.getPersonIsDoctor(Number(p1.insertId))).toBe(false);

    const [p2] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Doctor no")]);
    await db.execute("INSERT INTO person_profiles (person_id, is_doctor) VALUES (?, 0)", [Number(p2.insertId)]);
    expect(await credit.getPersonIsDoctor(Number(p2.insertId))).toBe(false);

    const [p3] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Doctor yes")]);
    await db.execute("INSERT INTO person_profiles (person_id, is_doctor) VALUES (?, 1)", [Number(p3.insertId)]);
    expect(await credit.getPersonIsDoctor(Number(p3.insertId))).toBe(true);
  });

  it("listCategoryChangeEmployments finds only employments whose consecutive terms change category, within scope", async () => {
    const d = await newDepartment();
    const other = await newDepartment();
    const changed = await newEmployment({
      departmentId: d,
      terms: [
        { start: "2024-01-01", categoryId: CATEGORY_A },
        { start: "2025-01-01", categoryId: CATEGORY_B },
      ],
    });
    const sameCategory = await newEmployment({
      departmentId: d,
      terms: [
        { start: "2024-01-01", categoryId: CATEGORY_A },
        { start: "2025-01-01", categoryId: CATEGORY_A },
      ],
    });
    const single = await newEmployment({ departmentId: d });
    const elsewhere = await newEmployment({
      departmentId: other,
      terms: [
        { start: "2024-01-01", categoryId: CATEGORY_B },
        { start: "2025-01-01", categoryId: CATEGORY_A },
      ],
    });

    const scoped = await credit.listCategoryChangeEmployments(CAMPUS, { scope: inDepartments(d), user: null, limit: 1000 });
    expect(scoped).toContain(changed.employmentId);
    expect(scoped).not.toContain(sameCategory.employmentId);
    expect(scoped).not.toContain(single.employmentId);
    expect(scoped).not.toContain(elsewhere.employmentId);

    const everything = await credit.listCategoryChangeEmployments(CAMPUS, { scope: ALL, user: null, limit: 1000 });
    expect(everything).toEqual(expect.arrayContaining([changed.employmentId, elsewhere.employmentId]));
    expect(await credit.listCategoryChangeEmployments(CAMPUS, { scope: ALL, user: null, limit: 1 })).toHaveLength(1);
    expect(await credit.listCategoryChangeEmployments(CAMPUS, { scope: inDepartments(), user: null, limit: 1000 })).toEqual([]);
  });
});

// The lock checks of the policy settings and of a leave type's year basis. Each case runs in a transaction that is rolled back,
// on a scratch campus / leave type of its own, so rows posted by other tests (and left behind) never decide the answer.
async function inRollback(fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await fn(conn);
  } finally {
    await conn.rollback();
    conn.release();
  }
}

async function scratchCampus(conn) {
  const code = unique("LK").slice(-20);
  const [r] = await conn.execute("INSERT INTO campuses (code, name) VALUES (?, ?)", [code, `${code} scratch`]);
  return Number(r.insertId);
}

async function scratchLeaveType(conn) {
  const [r] = await conn.execute(
    "INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')",
    [CAMPUS, unique("Y").slice(-10), unique("Lock check type")],
  );
  return Number(r.insertId);
}

describe("leaveLedgerRepository lock checks on MySQL", () => {
  it("hasPostedCredits is false for a campus with no ledger rows and for one with only opening / adjustment rows", async () => {
    const { employmentId } = await newEmployment({});
    await inRollback(async (conn) => {
      const scratch = await scratchCampus(conn);
      expect(await ledger.hasPostedCredits(scratch, conn)).toBe(false);
      await ledger.insertEntry(entry(employmentId, { campusId: scratch, entryKind: "OPENING", creditKey: "OPENING", note: "Legacy balance" }), conn);
      await ledger.insertEntry(entry(employmentId, { campusId: scratch, entryKind: "ADJUSTMENT", creditKey: null, note: "Correction" }), conn);
      expect(await ledger.hasPostedCredits(scratch, conn)).toBe(false);
    });
  });

  it("hasPostedCredits is true once a CREDIT, a LAPSE or a CARRY_FORWARD row exists for the campus", async () => {
    const { employmentId } = await newEmployment({});
    for (const kind of [
      { entryKind: "CREDIT" },
      { entryKind: "LAPSE", days: -10, creditKey: "L:2027-01-01" },
      { entryKind: "CARRY_FORWARD", days: 10, creditKey: "C:in:2026-01-01" },
    ]) {
      await inRollback(async (conn) => {
        const scratch = await scratchCampus(conn);
        await ledger.insertEntry(entry(employmentId, { campusId: scratch, ...kind }), conn);
        expect(await ledger.hasPostedCredits(scratch, conn)).toBe(true);
      });
    }
  });

  it("hasPostedCredits looks only at the given campus", async () => {
    const { employmentId } = await newEmployment({});
    await inRollback(async (conn) => {
      const scratch = await scratchCampus(conn);
      const other = await scratchCampus(conn);
      await ledger.insertEntry(entry(employmentId, { campusId: other }), conn);
      expect(await ledger.hasPostedCredits(scratch, conn)).toBe(false);
      expect(await ledger.hasPostedCredits(other, conn)).toBe(true);
    });
  });

  it("hasEntriesForLeaveType is false for a type without rows and true once it has a row of any kind", async () => {
    const { employmentId } = await newEmployment({});
    await inRollback(async (conn) => {
      const typeId = await scratchLeaveType(conn);
      const otherType = await scratchLeaveType(conn);
      expect(await ledger.hasEntriesForLeaveType(typeId, conn)).toBe(false);
      await ledger.insertEntry(entry(employmentId, { leaveTypeId: otherType }), conn);
      expect(await ledger.hasEntriesForLeaveType(typeId, conn)).toBe(false);
      await ledger.insertEntry(entry(employmentId, { leaveTypeId: typeId, entryKind: "OPENING", creditKey: "OPENING", note: "Legacy balance" }), conn);
      expect(await ledger.hasEntriesForLeaveType(typeId, conn)).toBe(true);
    });
  });
});

describe("opening-balance bulk entry on MySQL (departmentIds, categoryId, listOpeningKeys)", () => {
  it("listEmploymentsForRun with departmentIds returns only those departments and carries the current category", async () => {
    const d1 = await newDepartment();
    const d2 = await newDepartment();
    const d3 = await newDepartment();
    const a = await newEmployment({ departmentId: d1, terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const b = await newEmployment({ departmentId: d2, terms: [{ start: "2025-01-01", categoryId: CATEGORY_B }] });
    await newEmployment({ departmentId: d3, terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const rows = await credit.listEmploymentsForRun(CAMPUS, { scope: ALL, user: null, filters: { accrualStartDate: ACCRUAL_START, departmentIds: [d1, d2] }, limit: 100 });
    expect(rows.map((r) => r.employmentId).sort((x, y) => x - y)).toEqual([a.employmentId, b.employmentId].sort((x, y) => x - y));
    expect(rows.find((r) => r.employmentId === a.employmentId).categoryId).toBe(CATEGORY_A);
    expect(rows.find((r) => r.employmentId === b.employmentId).categoryId).toBe(CATEGORY_B);
  });

  it("listOpeningKeys returns the recorded opening balance as days text, ignores other kinds, and an empty list gives an empty map", async () => {
    const d = await newDepartment();
    const { employmentId } = await newEmployment({ departmentId: d, terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    await ledger.insertEntry(entry(employmentId, { entryKind: "OPENING", creditKey: "OPENING", days: 50, effectiveOn: "2026-12-31", note: "Opening balance from old system" }));
    await ledger.insertEntry(entry(employmentId, { leaveTypeId: TYPE_2 }));
    const keys = await ledger.listOpeningKeys([employmentId]);
    expect([...keys.entries()]).toEqual([[`${employmentId}:${TYPE_1}`, "5.0"]]);
    expect((await ledger.listOpeningKeys([])).size).toBe(0);
  });
});

