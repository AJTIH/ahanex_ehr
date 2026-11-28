import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
// A fixed policy, so another test changing app_settings cannot move these cycles. Every as-of date below is explicit and in the
// past, so the results do not depend on the day the test runs (only listAwaiting uses the real today, which is later still).
const POLICY = { accrualStartDate: "2025-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn(async () => POLICY) } }));

const { leaveCreditService } = await import("@/features/leave-balance/services/leaveCreditService");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");

const AS_OF = "2026-03-15";

let CAMPUS;
let ORG;
let CATEGORY_A;
let CATEGORY_B;
let TYPE; // 12 days a year, monthly (1.0 on each service-month date), lapsing; uncapped in A, capped at 5 days in B
let TYPE_ESI; // the same in category A, but excluding ESI employees
let TYPE_ESI_CODE;
let actor;

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [categories] = await db.query("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [CATEGORY_A, CATEGORY_B] = categories.map((c) => Number(c.id));

  const [t] = await db.execute(
    "INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')",
    [CAMPUS, unique("C").slice(-10), unique("Credit service type")],
  );
  TYPE = Number(t.insertId);
  await db.execute(
    "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 0)",
    [TYPE, CATEGORY_A],
  );
  await db.execute(
    "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, 5.0, 1, 0)",
    [TYPE, CATEGORY_B],
  );

  TYPE_ESI_CODE = unique("X").slice(-10);
  const [e] = await db.execute(
    "INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')",
    [CAMPUS, TYPE_ESI_CODE, unique("Credit service no-ESI type")],
  );
  TYPE_ESI = Number(e.insertId);
  await db.execute(
    "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 1)",
    [TYPE_ESI, CATEGORY_A],
  );
  actor = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
});
afterAll(closePool);

// An employment with its terms (the last ACTIVE, earlier ones CLOSED); `endedOn` ends the employment (and its last term).
async function newEmployment({ startedOn = "2025-01-01", endedOn = null, terms, esi = false }) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Credit person")]);
  const personId = Number(person.insertId);
  if (esi) await db.execute("INSERT INTO person_statutory (person_id, esi_status) VALUES (?, 1)", [personId]);
  const [employment] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason) VALUES (?, ?, ?, ?, ?, ?)", [
    CAMPUS,
    personId,
    nextEmployeeNo() + 10_000_000_000,
    startedOn,
    endedOn,
    endedOn ? "RESIGNED" : null,
  ]);
  const employmentId = Number(employment.insertId);
  for (const [i, term] of terms.entries()) {
    const last = i === terms.length - 1;
    const status = !last ? "CLOSED" : endedOn ? "LEFT" : "ACTIVE";
    await db.execute(
      `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status, closed_reason, left_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [CAMPUS, personId, employmentId, term.categoryId, ORG, nextEmployeeNo(), term.start, status, last ? null : "CONVERTED", status === "LEFT" ? endedOn : null],
    );
  }
  return employmentId;
}

const run = (employmentId, asOf = AS_OF) => ({ employmentId, asOf });
const rowsOf = async (employmentId, leaveTypeId = TYPE) =>
  (
    await db.query(
      `SELECT entry_kind, credit_key, days, DATE_FORMAT(cycle_start, '%Y-%m-%d') AS cycle_start, DATE_FORMAT(effective_on, '%Y-%m-%d') AS effective_on
         FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ? ORDER BY id`,
      [employmentId, leaveTypeId],
    )
  )[0];
const countAll = async (employmentId) => Number((await one("SELECT COUNT(*) AS n FROM leave_balance_entries WHERE employment_id = ?", [employmentId])).n);
const sumOf = async (employmentId) =>
  Number((await one("SELECT COALESCE(SUM(days), 0) AS total FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ?", [employmentId, TYPE])).total);
const auditsOf = async (employmentId) =>
  (
    await db.query(
      "SELECT actor_user_id, new_values FROM audit_events WHERE event_type = 'LEAVE_CREDITS_POSTED' AND entity_type = 'employments' AND entity_id = ? ORDER BY id",
      [employmentId],
    )
  )[0].map((r) => ({ actorUserId: Number(r.actor_user_id), newValues: typeof r.new_values === "string" ? JSON.parse(r.new_values) : r.new_values }));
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
const monthKeys = (cycleStart, n) => Array.from({ length: n }, (_, i) => `M:${cycleStart}:${i + 1}`);

// Every awaiting item of one employment, over all pages of the list.
async function awaitingOf(employmentId) {
  const found = [];
  for (let page = 1; ; page += 1) {
    const result = await leaveLedgerService.listAwaiting(actor, { page, pageSize: 100 });
    found.push(...result.items.filter((i) => i.employmentId === employmentId));
    if (page * 100 >= result.total) return found;
  }
}

describe("leaveCreditService on MySQL", () => {
  // Category A from 2025-01-01, as of 2026-03-15: the 12 credits of 2025, the 2025 year-end lapse of 12.0, and the credits of
  // 1 Jan, 1 Feb and 1 Mar 2026 - 16 rows of TYPE, balance 3.0.
  it("posts once: a second post writes 0 rows and audits nothing more", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const first = await leaveCreditService.post(actor, run(employmentId));
    expect(first).toMatchObject({ asOf: AS_OF, employees: 1, alreadyCredited: 0, failed: [] });
    expect(first.rows).toBe(await countAll(employmentId));

    const rows = await rowsOf(employmentId);
    expect(rows.filter((r) => r.entry_kind === "CREDIT").map((r) => r.credit_key)).toEqual([...monthKeys("2025-01-01", 12), ...monthKeys("2026-01-01", 3)]);
    expect(rows.filter((r) => r.entry_kind !== "CREDIT")).toEqual([{ entry_kind: "LAPSE", credit_key: "L:2025-01-01", days: "-12.0", cycle_start: "2025-01-01", effective_on: "2025-12-31" }]);
    expect(await sumOf(employmentId)).toBe(3);

    const second = await leaveCreditService.post(actor, run(employmentId));
    expect(second).toEqual({ asOf: AS_OF, employees: 1, rows: 0, days: "0.0", alreadyCredited: 0, failed: [] });
    expect(await countAll(employmentId)).toBe(first.rows);

    // One audit row (the second run wrote nothing): counts of THIS employment only, no person data.
    const audits = await auditsOf(employmentId);
    expect(audits).toHaveLength(1);
    expect(audits[0].actorUserId).toBe(actor.id);
    expect(audits[0].newValues).toMatchObject({ asOf: AS_OF, rows: first.rows, days: first.days, alreadyCredited: 0 });
    expect(audits[0].newValues.lapses).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(audits[0].newValues)).not.toMatch(/esi|gender/i);
  });

  it("two concurrent posts: neither throws, and the ledger holds exactly one run's rows", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const outcomes = await Promise.allSettled([leaveCreditService.post(actor, run(employmentId)), leaveCreditService.post(actor, run(employmentId))]);
    expect(outcomes.map((o) => o.status)).toEqual(["fulfilled", "fulfilled"]);
    const [a, b] = outcomes.map((o) => o.value);
    expect(a.failed).toEqual([]);
    expect(b.failed).toEqual([]);
    // The employment lock serialises them: one writes everything, the other finds it all posted.
    expect(Math.min(a.rows, b.rows)).toBe(0);
    expect(a.rows + b.rows).toBe(await countAll(employmentId));
    expect(await rowsOf(employmentId)).toHaveLength(16);
    expect(await sumOf(employmentId)).toBe(3);
    expect(await auditsOf(employmentId)).toHaveLength(1);
  });

  it("writes nothing for an as-of date before the accrual start", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    await expect(leaveCreditService.post(actor, run(employmentId, "2024-12-31"))).resolves.toEqual({
      asOf: "2024-12-31",
      employees: 1,
      rows: 0,
      days: "0.0",
      alreadyCredited: 0,
      failed: [],
      beforeAccrualStart: true,
      accrualStartDate: "2025-01-01",
    });
    expect(await countAll(employmentId)).toBe(0);
    expect(await auditsOf(employmentId)).toEqual([]);
  });

  it("credits an employment that ended mid-year only up to its end date, with no lapse", async () => {
    const employmentId = await newEmployment({ endedOn: "2025-05-15", terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const result = await leaveCreditService.post(actor, run(employmentId));
    expect(result).toMatchObject({ employees: 1, failed: [] });
    const rows = await rowsOf(employmentId);
    expect(rows.map((r) => [r.entry_kind, r.credit_key, r.days, r.effective_on])).toEqual([
      ["CREDIT", "M:2025-01-01:1", "1.0", "2025-01-01"],
      ["CREDIT", "M:2025-01-01:2", "1.0", "2025-02-01"],
      ["CREDIT", "M:2025-01-01:3", "1.0", "2025-03-01"],
      ["CREDIT", "M:2025-01-01:4", "1.0", "2025-04-01"],
      ["CREDIT", "M:2025-01-01:5", "1.0", "2025-05-01"],
    ]);
    const [[late]] = await db.query("SELECT COUNT(*) AS n FROM leave_balance_entries WHERE employment_id = ? AND effective_on > '2025-05-15'", [employmentId]);
    expect(Number(late.n)).toBe(0);
  });

  // Category A from 2025-01-01, B (TYPE capped at 5) from 2025-07-01, S3 = HR_DECIDES: the old cycle 2025-01-01..2025-06-30 is
  // credited (6 x 1.0) and then held for HR - no LAPSE and no CARRY_FORWARD row. The 6.0 awaiting balance stays above the new
  // cap of 5, so the new category's credits are skipped "at maximum balance".
  it("a category change under HR_DECIDES writes no LAPSE / CARRY rows and the old balance shows in listAwaiting", async () => {
    const employmentId = await newEmployment({
      terms: [
        { start: "2025-01-01", categoryId: CATEGORY_A },
        { start: "2025-07-01", categoryId: CATEGORY_B },
      ],
    });
    const result = await leaveCreditService.post(actor, run(employmentId));
    expect(result).toMatchObject({ employees: 1, failed: [] });
    const rows = await rowsOf(employmentId);
    expect(rows.map((r) => [r.entry_kind, r.credit_key])).toEqual(monthKeys("2025-01-01", 6).map((k) => ["CREDIT", k]));
    expect(rows.filter((r) => r.entry_kind === "LAPSE" || r.entry_kind === "CARRY_FORWARD")).toEqual([]);

    const items = (await awaitingOf(employmentId)).filter((i) => i.leaveTypeId === TYPE);
    expect(items).toEqual([expect.objectContaining({ cycleStart: "2025-01-01", cycleEnd: "2025-06-30", remaining: "6.0", creditsPending: false })]);
  });

  it("preview writes nothing, and hides the ESI reason as NOT_ELIGIBLE", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }], esi: true });
    const [[auditsBefore]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE actor_user_id = ?", [actor.id]);

    const preview = await leaveCreditService.preview(actor, run(employmentId));
    expect(preview.asOf).toBe(AS_OF);
    expect(preview.employees).toHaveLength(1);
    const [employee] = preview.employees;
    expect(employee.employmentId).toBe(employmentId);
    expect(employee.rows.filter((r) => r.leaveTypeId === TYPE)).toHaveLength(16);
    expect(employee.rows.filter((r) => r.leaveTypeId === TYPE_ESI)).toEqual([]);
    expect(employee.skipped).toContainEqual({ code: TYPE_ESI_CODE, reason: "NOT_ELIGIBLE", onDate: "2025-01-01" });
    expect(preview.totals).toMatchObject({ employees: 1, rows: employee.rows.length });
    // (Values are not searched for "ESI": a seeded leave type may well have that code.)
    expect(JSON.stringify(preview)).not.toMatch(/ESI_EXCLUDED|"GENDER"/);
    expect(keysOf(preview).filter((k) => /esi|gender|^emp_?id$/i.test(k))).toEqual([]);

    expect(await countAll(employmentId)).toBe(0);
    const [[auditsAfter]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE actor_user_id = ?", [actor.id]);
    expect(Number(auditsAfter.n)).toBe(Number(auditsBefore.n));

    // Posting then writes what the preview showed, and never a row of the excluded type.
    const posted = await leaveCreditService.post(actor, run(employmentId));
    expect(posted.rows).toBe(employee.rows.length);
    expect(await rowsOf(employmentId, TYPE_ESI)).toEqual([]);
    const [audit] = await auditsOf(employmentId);
    expect(JSON.stringify(audit.newValues)).not.toMatch(/esi|gender/i);
  });
});
