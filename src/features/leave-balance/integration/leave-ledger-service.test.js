import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));
// A fixed policy, so another test changing app_settings cannot move these cycles. The accrual start lies in the past, so the
// real "today" (the service's as-of) is always after every date below.
const POLICY = { accrualStartDate: "2025-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
vi.mock("@/features/leave-balance/services/leaveCreditPolicyService", () => ({ leaveCreditPolicyService: { getPolicy: vi.fn(async () => POLICY) } }));

const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const credit = await import("@/features/leave-balance/repositories/leaveCreditRepository");
const { planPosting } = await import("@/features/leave-balance/rules/accrual");
const { leaveLedgerService } = await import("@/features/leave-balance/services/leaveLedgerService");

let CAMPUS;
let ORG;
let CATEGORY_A;
let CATEGORY_B;
let TYPE;
let TYPE_ESI;
let actor;

const pad = (n) => String(n).padStart(2, "0");

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  const [categories] = await db.query("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 2", [CAMPUS]);
  [CATEGORY_A, CATEGORY_B] = categories.map((c) => Number(c.id));
  // A casual-style type of its own: 12 days a year, monthly, lapsing; uncapped in category A, capped at 5 days in category B.
  const [t] = await db.execute(
    "INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')",
    [CAMPUS, unique("L").slice(-10), unique("Ledger service type")],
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
  // A type whose category-A rule excludes ESI employees (category B credits everyone, uncapped).
  const [e] = await db.execute(
    "INSERT INTO leave_types (campus_id, code, name, gender_restriction, doctors_only, is_active, year_basis) VALUES (?, ?, ?, 'ANY', 0, 1, 'COMMON_DATE')",
    [CAMPUS, unique("E").slice(-10), unique("Ledger service ESI type")],
  );
  TYPE_ESI = Number(e.insertId);
  await db.execute(
    "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 1)",
    [TYPE_ESI, CATEGORY_A],
  );
  await db.execute(
    "INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year, credit_mode, min_service_months, max_balance, lapses_at_year_end, excludes_esi) VALUES (?, ?, 12, 'MONTHLY', 0, NULL, 1, 0)",
    [TYPE_ESI, CATEGORY_B],
  );
  actor = await actorFor(await createUserWithRole({ roleCode: "ADMIN", campus: CAMPUS }), CAMPUS);
});
afterAll(closePool);

// An employment with its terms; the last term is ACTIVE, earlier ones CLOSED.
async function newEmployment({ startedOn = "2025-01-01", terms }) {
  const [person] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Ledger person")]);
  const personId = Number(person.insertId);
  const [employment] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, ?)", [
    CAMPUS,
    personId,
    nextEmployeeNo() + 10_000_000_000,
    startedOn,
  ]);
  const employmentId = Number(employment.insertId);
  for (const [i, term] of terms.entries()) {
    const last = i === terms.length - 1;
    await db.execute(
      `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status, closed_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [CAMPUS, personId, employmentId, term.categoryId, ORG, nextEmployeeNo(), term.start, last ? "ACTIVE" : "CLOSED", last ? null : "CONVERTED"],
    );
  }
  return employmentId;
}

// Category A from 2025-01-01, category B from 2025-07-01; the six monthly credits of the old cycle 2025-01-01..2025-06-30 posted
// (6.0 days), so that cycle is awaiting HR.
async function changedCategoryWithOldBalance() {
  const employmentId = await newEmployment({
    terms: [
      { start: "2025-01-01", categoryId: CATEGORY_A },
      { start: "2025-07-01", categoryId: CATEGORY_B },
    ],
  });
  for (let k = 1; k <= 6; k += 1) {
    await ledger.insertEntry({ campusId: CAMPUS, employmentId, leaveTypeId: TYPE, cycleStart: "2025-01-01", entryKind: "CREDIT", days: 10, effectiveOn: `2025-${pad(k)}-01`, creditKey: `M:2025-01-01:${k}`, note: null, createdBy: null });
  }
  return employmentId;
}

const rowsOf = async (employmentId) =>
  (
    await db.query(
      `SELECT entry_kind, credit_key, days, DATE_FORMAT(cycle_start, '%Y-%m-%d') AS cycle_start, DATE_FORMAT(effective_on, '%Y-%m-%d') AS effective_on
         FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ? ORDER BY id`,
      [employmentId, TYPE],
    )
  )[0];
const sumOf = async (employmentId) =>
  Number((await one("SELECT COALESCE(SUM(days), 0) AS total FROM leave_balance_entries WHERE employment_id = ? AND leave_type_id = ?", [employmentId, TYPE])).total);
// Every awaiting item of one employment, over all pages of the list.
async function awaitingOf(employmentId) {
  const found = [];
  for (let page = 1; ; page += 1) {
    const result = await leaveLedgerService.listAwaiting(actor, { page, pageSize: 100 });
    found.push(...result.items.filter((i) => i.employmentId === employmentId));
    if (page * 100 >= result.total) return found;
  }
}
const balanceShown = async (employmentId) => (await leaveLedgerService.getEmployee(actor, employmentId)).allowed.find((a) => a.leaveTypeId === TYPE).balance;

describe("leaveLedgerService on MySQL", () => {
  it("lists the old balance as awaiting HR (newest employments are looked at first)", async () => {
    const employmentId = await changedCategoryWithOldBalance();
    const items = await awaitingOf(employmentId);
    expect(items.filter((i) => i.leaveTypeId === TYPE)).toEqual([expect.objectContaining({ cycleStart: "2025-01-01", cycleEnd: "2025-06-30", remaining: "6.0", creditsPending: false })]);
  });

  it("an ESI employee on an excludes-ESI rule: the old balance (her opening) is awaiting with nothing pending, and can be lapsed", async () => {
    const employmentId = await newEmployment({
      terms: [
        { start: "2025-01-01", categoryId: CATEGORY_A },
        { start: "2025-07-01", categoryId: CATEGORY_B },
      ],
    });
    const personId = Number((await one("SELECT person_id FROM employments WHERE id = ?", [employmentId])).person_id);
    await db.execute("INSERT INTO person_statutory (person_id, esi_status) VALUES (?, 1)", [personId]);
    await leaveLedgerService.openingBalance(actor, employmentId, { leaveTypeId: TYPE_ESI, days: "2.5", effectiveOn: "2024-12-31", note: "Legacy balance" });

    const items = (await awaitingOf(employmentId)).filter((i) => i.leaveTypeId === TYPE_ESI);
    expect(items).toEqual([expect.objectContaining({ cycleStart: "2025-01-01", remaining: "2.5", creditsPending: false })]);
    expect(JSON.stringify(items)).not.toMatch(/esi/i);
    await expect(leaveLedgerService.lapseAwaiting(actor, employmentId, { leaveTypeId: TYPE_ESI, cycleStart: "2025-01-01", note: "Not carried" })).resolves.toEqual({ lapsed: "2.5" });
    const [[event]] = await db.query(
      "SELECT new_values FROM audit_events WHERE event_type = 'LEAVE_LAPSED' AND actor_user_id = ? AND JSON_EXTRACT(new_values, '$.employmentId') = ? LIMIT 1",
      [actor.id, employmentId],
    );
    expect(JSON.stringify(event.new_values)).not.toMatch(/esi|gender/i);
  });

  it("two concurrent carry-forwards of the same cycle: one succeeds, the second is refused, one C:out / C:in pair", async () => {
    const employmentId = await changedCategoryWithOldBalance();
    const input = { leaveTypeId: TYPE, cycleStart: "2025-01-01", days: "4.0", note: "Moved to the new category" };
    const outcomes = await Promise.allSettled([leaveLedgerService.carryForward(actor, employmentId, input), leaveLedgerService.carryForward(actor, employmentId, input)]);
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0].value).toEqual({ carried: "4.0", lapsed: "2.0", capped: false });
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ code: "CONFLICT", status: 409 });

    const rows = await rowsOf(employmentId);
    expect(rows.filter((r) => r.credit_key === "C:out:2025-01-01")).toEqual([{ entry_kind: "CARRY_FORWARD", credit_key: "C:out:2025-01-01", days: "-4.0", cycle_start: "2025-01-01", effective_on: "2025-06-30" }]);
    expect(rows.filter((r) => r.credit_key === "C:in:2025-01-01")).toEqual([{ entry_kind: "CARRY_FORWARD", credit_key: "C:in:2025-01-01", days: "4.0", cycle_start: "2025-07-01", effective_on: "2025-07-01" }]);
    expect(rows.filter((r) => r.credit_key === "L:2025-01-01")).toEqual([{ entry_kind: "LAPSE", credit_key: "L:2025-01-01", days: "-2.0", cycle_start: "2025-01-01", effective_on: "2025-06-30" }]);
    expect(rows).toHaveLength(9);

    // balance after = sum of rows (6.0 - 4.0 + 4.0 - 2.0)
    expect(await sumOf(employmentId)).toBe(4);
    expect(await balanceShown(employmentId)).toBe("4.0");

    // The cycle is closed: nothing waits any more, and a later lapse is refused.
    await expect(leaveLedgerService.lapseAwaiting(actor, employmentId, { leaveTypeId: TYPE, cycleStart: "2025-01-01", note: "Too late" })).rejects.toMatchObject({ code: "CONFLICT" });

    const [[audit]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'LEAVE_CARRIED_FORWARD' AND actor_user_id = ? AND JSON_EXTRACT(new_values, '$.employmentId') = ?", [actor.id, employmentId]);
    expect(Number(audit.n)).toBe(1);
  });

  it("caps a carry above the new category's max_balance and lapses the rest", async () => {
    const employmentId = await changedCategoryWithOldBalance();
    await expect(leaveLedgerService.carryForward(actor, employmentId, { leaveTypeId: TYPE, cycleStart: "2025-01-01", days: "6", note: "Carry everything" })).resolves.toEqual({
      carried: "5.0",
      lapsed: "1.0",
      capped: true,
    });
    const decided = (await rowsOf(employmentId)).filter((r) => r.entry_kind !== "CREDIT").map((r) => [r.credit_key, r.days]);
    expect(decided).toEqual([
      ["C:out:2025-01-01", "-5.0"],
      ["C:in:2025-01-01", "5.0"],
      ["L:2025-01-01", "-1.0"],
    ]);
    expect(await sumOf(employmentId)).toBe(5);
    expect(await balanceShown(employmentId)).toBe("5.0");
  });

  it("lapses the whole awaiting remainder", async () => {
    const employmentId = await changedCategoryWithOldBalance();
    await expect(leaveLedgerService.lapseAwaiting(actor, employmentId, { leaveTypeId: TYPE, cycleStart: "2025-01-01", note: "Not carried" })).resolves.toEqual({ lapsed: "6.0" });
    expect((await rowsOf(employmentId)).filter((r) => r.entry_kind === "LAPSE").map((r) => [r.credit_key, r.days])).toEqual([["L:2025-01-01", "-6.0"]]);
    expect(await sumOf(employmentId)).toBe(0);
  });

  it("a negative adjustment leaves no lapse: it lowers what is left in its cycle", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    for (let k = 1; k <= 12; k += 1) {
      await ledger.insertEntry({ campusId: CAMPUS, employmentId, leaveTypeId: TYPE, cycleStart: "2025-01-01", entryKind: "CREDIT", days: 10, effectiveOn: `2025-${pad(k)}-01`, creditKey: `M:2025-01-01:${k}`, note: null, createdBy: null });
    }
    await leaveLedgerService.adjust(actor, employmentId, { leaveTypeId: TYPE, days: "-12", effectiveOn: "2025-06-15", note: "Leave taken before the system" });

    const rows = await rowsOf(employmentId);
    expect(rows.filter((r) => r.entry_kind === "ADJUSTMENT")).toEqual([{ entry_kind: "ADJUSTMENT", credit_key: null, days: "-12.0", cycle_start: "2025-01-01", effective_on: "2025-06-15" }]);
    expect(rows.filter((r) => r.entry_kind === "LAPSE")).toEqual([]);

    // The year-end closure of 2025 finds nothing left, so no lapse is due for that cycle.
    const { rules, leaveTypes } = await credit.loadRules(CAMPUS);
    const { entries } = planPosting({
      employment: { startedOn: "2025-01-01", endedOn: null },
      terms: await credit.listTerms(employmentId),
      rules,
      leaveTypes,
      policy: POLICY,
      ledger: await ledger.listAllForEmployment(employmentId),
      person: { gender: null, isEsi: false },
      asOf: "2026-06-30",
    });
    expect(entries.filter((e) => e.leaveTypeId === TYPE && e.creditKey === "L:2025-01-01")).toEqual([]);
    expect(await sumOf(employmentId)).toBe(0);
    expect(await balanceShown(employmentId)).toBe("0.0");
  });

  it("writes one opening balance per employment and leave type, even when two arrive together", async () => {
    const employmentId = await newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
    const input = { leaveTypeId: TYPE, days: "2.5", effectiveOn: "2024-12-31", note: "Legacy balance" };
    const outcomes = await Promise.allSettled([leaveLedgerService.openingBalance(actor, employmentId, input), leaveLedgerService.openingBalance(actor, employmentId, input)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/already recorded/) });
    expect(await rowsOf(employmentId)).toEqual([{ entry_kind: "OPENING", credit_key: "OPENING", days: "2.5", cycle_start: "2025-01-01", effective_on: "2024-12-31" }]);

    const [[event]] = await db.query(
      "SELECT new_values FROM audit_events WHERE event_type = 'LEAVE_BALANCE_ADJUSTED' AND actor_user_id = ? AND JSON_EXTRACT(new_values, '$.employmentId') = ? ORDER BY id DESC LIMIT 1",
      [actor.id, employmentId],
    );
    const text = typeof event.new_values === "string" ? event.new_values : JSON.stringify(event.new_values);
    expect(text).not.toContain("Legacy balance");
    expect(text).not.toMatch(/esi/i);
  });
});

describe("leaveLedgerService.openingBalances on MySQL (bulk opening balances)", () => {
  const input = (patch = {}) => ({ asOn: "2024-12-31", note: "Opening balance from old system", entries: [{ leaveTypeId: TYPE, days: "5" }, { leaveTypeId: TYPE_ESI, days: "2.5" }], ...patch });
  const newOne = () => newEmployment({ terms: [{ start: "2025-01-01", categoryId: CATEGORY_A }] });
  const rowCount = async (employmentId) => Number((await one("SELECT COUNT(*) AS n FROM leave_balance_entries WHERE employment_id = ?", [employmentId])).n);

  it("writes one OPENING row per entry with an audit row each, and the ledger sum equals the entered days", async () => {
    const employmentId = await newOne();
    expect(await leaveLedgerService.openingBalances(actor, employmentId, input())).toEqual({ saved: 2, skipped: [] });
    expect(await rowsOf(employmentId)).toEqual([expect.objectContaining({ entry_kind: "OPENING", credit_key: "OPENING", days: "5.0", effective_on: "2024-12-31" })]);
    expect(await sumOf(employmentId)).toBe(5);
    const audits = await one("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'LEAVE_BALANCE_ADJUSTED' AND actor_user_id = ? AND JSON_EXTRACT(new_values, '$.employmentId') = ?", [actor.id, employmentId]);
    expect(Number(audits.n)).toBe(2);
  });

  it("a second call saves nothing, reports both as already recorded and writes no extra row", async () => {
    const employmentId = await newOne();
    await leaveLedgerService.openingBalances(actor, employmentId, input());
    const second = await leaveLedgerService.openingBalances(actor, employmentId, input());
    expect(second).toEqual({ saved: 0, skipped: [{ leaveTypeId: TYPE, reason: "ALREADY_RECORDED" }, { leaveTypeId: TYPE_ESI, reason: "ALREADY_RECORDED" }] });
    expect(await rowCount(employmentId)).toBe(2);
  });

  it("refuses a date on or after the accrual start and a days value with two decimals, and writes nothing", async () => {
    const employmentId = await newOne();
    await expect(leaveLedgerService.openingBalances(actor, employmentId, input({ asOn: "2025-01-01" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: expect.stringMatching(/must be before 2025-01-01/) });
    // the days field is checked by the schema, whose ZodError the action layer turns into a field message
    await expect(leaveLedgerService.openingBalances(actor, employmentId, input({ entries: [{ leaveTypeId: TYPE, days: "2.55" }] }))).rejects.toMatchObject({ name: "ZodError", message: expect.stringMatching(/at most one decimal place/) });
    expect(await rowCount(employmentId)).toBe(0);
  });

  it("is refused for a user without the campus-wide Adjust right", async () => {
    const employmentId = await newOne();
    const viewer = await actorFor(await createUserWithRole({ roleCode: "VIEWER", campus: CAMPUS }), CAMPUS);
    await expect(leaveLedgerService.openingBalances(viewer, employmentId, input())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rolls the whole employee back when one entry names a leave type that is not of this campus", async () => {
    const employmentId = await newOne();
    await expect(leaveLedgerService.openingBalances(actor, employmentId, input({ entries: [{ leaveTypeId: TYPE, days: "5" }, { leaveTypeId: 2_000_000_000, days: "1" }] }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await rowCount(employmentId)).toBe(0);
  });
});

