import { describe, expect, it } from "vitest";
import { monthlyIncrement, planPosting, roundToHalf } from "@/features/leave-balance/rules/accrual";

// Categories and leave types (ids only matter as Map keys).
const PERM = 1;
const CONTRACT = 2;
const NATS = 3;
const EMPTY_CATEGORY = 9;
const CL = 10;
const AL = 11;
const CNFL = 12;
const ML = 13;
const CONF = 14;
const EL = 16;

const DEFAULT_POLICY = {
  accrualStartDate: "2027-01-01",
  commonYearEnd: "12-31",
  categoryChangeYear: "RESTART",
  categoryChangeBalance: "HR_DECIDES",
  firstCredit: "JOINING_DAY",
};

const rule = (patch = {}) => ({
  daysPerYear: 12,
  creditMode: "MONTHLY",
  minServiceMonths: 0,
  maxBalance: null,
  lapsesAtYearEnd: true,
  excludesEsi: false,
  ...patch,
});
const type = (patch = {}) => ({
  code: "CL",
  isActive: true,
  yearBasis: "COMMON_DATE",
  genderRestriction: "ANY",
  doctorsOnly: false,
  ...patch,
});
const rulesOf = (entries) => new Map(entries.map(([category, perType]) => [category, new Map(perType)]));

function plan({
  startedOn,
  endedOn = null,
  terms,
  rules,
  leaveTypes = new Map([[CL, type()]]),
  person = { gender: "FEMALE", isEsi: false },
  policy = {},
  ledger = [],
  asOf,
}) {
  return planPosting({
    employment: { id: 1, startedOn, endedOn },
    terms: terms ?? [{ startOn: startedOn, categoryId: PERM }],
    rules: rules ?? rulesOf([[PERM, [[CL, rule()]]]]),
    leaveTypes,
    person,
    policy: { ...DEFAULT_POLICY, ...policy },
    ledger,
    asOf,
  });
}

const credit = (effectiveOn, cycleStart, k, days = 10, leaveTypeId = CL, note = null) => ({
  leaveTypeId,
  entryKind: "CREDIT",
  days,
  effectiveOn,
  cycleStart,
  creditKey: `M:${cycleStart}:${k}`,
  note,
});
const toLedger = (e) => ({
  leaveTypeId: e.leaveTypeId,
  entryKind: e.entryKind,
  creditKey: e.creditKey,
  days: e.days,
  effectiveOn: e.effectiveOn,
  cycleStart: e.cycleStart,
});
const EMPTY = { entries: [], skipped: [], awaiting: [] };

describe("roundToHalf / monthlyIncrement", () => {
  it("rounds to the nearest half day", () => {
    expect(roundToHalf(0.8333)).toBe(1);
    expect(roundToHalf(1.6667)).toBe(1.5);
    expect(roundToHalf(0.25)).toBe(0.5);
    expect(roundToHalf(2)).toBe(2);
  });

  it("gives the increment for the k-th month", () => {
    expect(monthlyIncrement(12, 1)).toBe(1);
    expect(monthlyIncrement(6, 1)).toBe(0.5);
    expect(monthlyIncrement(18, 2)).toBe(1.5);
    expect(monthlyIncrement(10, 1)).toBe(1);
    expect(monthlyIncrement(10, 2)).toBe(0.5);
    expect(monthlyIncrement(10, 3)).toBe(1);
    expect(monthlyIncrement(12, 11)).toBe(1);
  });

  it("the 12 increments of 10 days a year sum to 10", () => {
    let total = 0;
    for (let k = 1; k <= 12; k += 1) total += monthlyIncrement(10, k);
    expect(total).toBe(10);
  });
});

describe("planPosting - monthly credit dates", () => {
  it("credits a common-date type on the service-month dates from 2027 only", () => {
    const result = plan({ startedOn: "2026-03-20", asOf: "2027-03-25" });
    expect(result).toEqual({
      entries: [
        credit("2027-01-20", "2027-01-01", 1),
        credit("2027-02-20", "2027-01-01", 2),
        credit("2027-03-20", "2027-01-01", 3),
      ],
      skipped: [],
      awaiting: [],
    });
  });

  it("continues a running service-year cycle at its month number", () => {
    const result = plan({
      startedOn: "2026-03-20",
      asOf: "2027-03-25",
      rules: rulesOf([[PERM, [[AL, rule({ lapsesAtYearEnd: false })]]]]),
      leaveTypes: new Map([[AL, type({ code: "AL", yearBasis: "SERVICE_YEAR" })]]),
    });
    expect(result.entries).toEqual([
      credit("2027-01-20", "2026-03-20", 11, 10, AL),
      credit("2027-02-20", "2026-03-20", 12, 10, AL),
      credit("2027-03-20", "2027-03-20", 1, 10, AL),
    ]);
    expect(result.entries[0].days / 10).toBe(monthlyIncrement(12, 11));
  });

  it("lapses a service-year cycle at its own end when the type lapses", () => {
    const result = plan({
      startedOn: "2026-03-20",
      asOf: "2027-03-25",
      rules: rulesOf([[PERM, [[AL, rule()]]]]),
      leaveTypes: new Map([[AL, type({ code: "AL", yearBasis: "SERVICE_YEAR" })]]),
    });
    expect(result.entries).toEqual([
      credit("2027-01-20", "2026-03-20", 11, 10, AL),
      credit("2027-02-20", "2026-03-20", 12, 10, AL),
      { leaveTypeId: AL, entryKind: "LAPSE", days: -20, effectiveOn: "2027-03-19", cycleStart: "2026-03-20", creditKey: "L:2026-03-20", note: null },
      credit("2027-03-20", "2027-03-20", 1, 10, AL),
    ]);
  });

  it("restarts k in the new common year and lapses the part-year cycle once it has ended", () => {
    const lapse = { leaveTypeId: CL, entryKind: "LAPSE", days: -30, effectiveOn: "2027-12-31", cycleStart: "2027-10-20", creditKey: "L:2027-10-20", note: null };
    const firstYear = [credit("2027-10-20", "2027-10-20", 1), credit("2027-11-20", "2027-10-20", 2), credit("2027-12-20", "2027-10-20", 3)];

    expect(plan({ startedOn: "2027-10-20", asOf: "2027-12-31" }).entries).toEqual(firstYear);
    expect(plan({ startedOn: "2027-10-20", asOf: "2028-01-01" }).entries).toEqual([...firstYear, lapse]);
    expect(plan({ startedOn: "2027-10-20", asOf: "2028-01-20" }).entries).toEqual([
      ...firstYear,
      lapse,
      credit("2028-01-20", "2028-01-01", 1),
    ]);
  });

  it("gives the first credit one month after joining with AFTER_FIRST_MONTH", () => {
    const result = plan({ startedOn: "2027-03-20", asOf: "2027-05-25", policy: { firstCredit: "AFTER_FIRST_MONTH" } });
    expect(result.entries).toEqual([credit("2027-04-20", "2027-03-20", 1), credit("2027-05-20", "2027-03-20", 2)]);
  });

  it("AFTER_FIRST_MONTH applies to the joiner only; a category-change segment credits on its first day", () => {
    const result = plan({
      startedOn: "2027-03-20",
      asOf: "2027-09-15",
      terms: [
        { startOn: "2027-03-20", categoryId: NATS },
        { startOn: "2027-09-01", categoryId: PERM },
      ],
      rules: rulesOf([
        [NATS, [[CL, rule({ daysPerYear: 6 })]]],
        [PERM, [[CL, rule({ daysPerYear: 12 })]]],
      ]),
      policy: { firstCredit: "AFTER_FIRST_MONTH" },
    });
    expect(result.entries).toEqual([
      credit("2027-04-20", "2027-03-20", 1, 5),
      credit("2027-05-20", "2027-03-20", 2, 5),
      credit("2027-06-20", "2027-03-20", 3, 5),
      credit("2027-07-20", "2027-03-20", 4, 5),
      credit("2027-08-20", "2027-03-20", 5, 5),
      credit("2027-09-01", "2027-09-01", 1, 10),
    ]);
    expect(result.awaiting).toEqual([{ leaveTypeId: CL, cycleStart: "2027-03-20", cycleEnd: "2027-08-31", remainingTenths: 25 }]);
  });

  it("keeps a 31st joiner's dates on the anchor and is idempotent (Review Focus 1)", () => {
    const first = plan({ startedOn: "2027-01-31", asOf: "2027-05-15" });
    expect(first.entries).toEqual([
      credit("2027-01-31", "2027-01-31", 1),
      credit("2027-02-28", "2027-01-31", 2),
      credit("2027-03-31", "2027-01-31", 3),
      credit("2027-04-30", "2027-01-31", 4),
    ]);
    expect(plan({ startedOn: "2027-01-31", asOf: "2027-05-15" })).toEqual(first);

    const again = plan({ startedOn: "2027-01-31", asOf: "2027-05-15", ledger: first.entries.slice(0, 2).map(toLedger) });
    expect(again.entries).toEqual(first.entries.slice(2));
    expect(again.skipped).toEqual([{ leaveTypeId: CL, reason: "ALREADY_CREDITED", onDate: "2027-01-31" }]);
    const keys = [...again.entries, ...first.entries.slice(0, 2)].map((e) => e.creditKey);
    expect(new Set(keys).size).toBe(4);
  });

  it("does not restart or lapse at a renewal into the same category (Review Focus 2)", () => {
    const rules = rulesOf([[CONTRACT, [[CL, rule()]]]]);
    const renewed = plan({
      startedOn: "2027-03-01",
      asOf: "2027-10-15",
      rules,
      terms: [
        { startOn: "2027-03-01", categoryId: CONTRACT },
        { startOn: "2027-09-01", categoryId: CONTRACT },
      ],
    });
    const single = plan({ startedOn: "2027-03-01", asOf: "2027-10-15", rules, terms: [{ startOn: "2027-03-01", categoryId: CONTRACT }] });
    expect(renewed).toEqual(single);
    expect(renewed.entries.map((e) => e.creditKey)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((k) => `M:2027-03-01:${k}`));
    expect(renewed.entries.every((e) => e.entryKind === "CREDIT" && e.days === 10)).toBe(true);
    expect(renewed.awaiting).toEqual([]);
  });

  it("skips months before the minimum service but keeps their place in k", () => {
    const result = plan({ startedOn: "2027-01-10", asOf: "2027-04-15", rules: rulesOf([[PERM, [[CL, rule({ minServiceMonths: 2 })]]]]) });
    expect(result.entries).toEqual([credit("2027-03-10", "2027-01-10", 3), credit("2027-04-10", "2027-01-10", 4)]);
    expect(result.skipped).toEqual([{ leaveTypeId: CL, reason: "BELOW_MIN_SERVICE", onDate: "2027-01-10" }]);
  });
});

describe("planPosting - category change (spec example: NATS 6/yr from 2027-03-01, Permanent 12/yr from 2027-09-01)", () => {
  const terms = [
    { startOn: "2027-03-01", categoryId: NATS },
    { startOn: "2027-09-01", categoryId: PERM },
  ];
  const natsCredits = [1, 2, 3, 4, 5, 6].map((k) => credit(`2027-0${k + 2}-01`, "2027-03-01", k, 5));
  const permFirst = credit("2027-09-01", "2027-09-01", 1, 10);
  const run = (policy, permRules = [[CL, rule({ daysPerYear: 12 })]], extra = {}) =>
    plan({
      startedOn: "2027-03-01",
      asOf: "2027-09-15",
      terms,
      rules: rulesOf([
        [NATS, [[CL, rule({ daysPerYear: 6 })]]],
        [PERM, permRules],
      ]),
      policy,
      ...extra,
    });

  it("HR_DECIDES: holds the old cycle in awaiting, writes no lapse or carry, restarts at month 1", () => {
    const result = run({ categoryChangeBalance: "HR_DECIDES" });
    expect(result.entries).toEqual([...natsCredits, permFirst]);
    expect(permFirst.days / 10).toBe(monthlyIncrement(12, 1));
    expect(result.awaiting).toEqual([{ leaveTypeId: CL, cycleStart: "2027-03-01", cycleEnd: "2027-08-31", remainingTenths: 30 }]);
    expect(result.entries.some((e) => e.entryKind !== "CREDIT")).toBe(false);
    expect(result.skipped).toEqual([]);
  });

  it("HR_DECIDES: a cycle HR has already lapsed is no longer awaiting", () => {
    const ledger = [
      ...natsCredits.map(toLedger),
      { leaveTypeId: CL, entryKind: "LAPSE", creditKey: "L:2027-03-01", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-03-01" },
    ];
    const result = run({ categoryChangeBalance: "HR_DECIDES" }, undefined, { ledger });
    expect(result.entries).toEqual([permFirst]);
    expect(result.awaiting).toEqual([]);
  });

  it("LAPSE_ALL: lapses the old balance on the last day of the old category", () => {
    const result = run({ categoryChangeBalance: "LAPSE_ALL" });
    expect(result.entries).toEqual([
      ...natsCredits,
      { leaveTypeId: CL, entryKind: "LAPSE", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-03-01", creditKey: "L:2027-03-01", note: null },
      permFirst,
    ]);
    expect(result.awaiting).toEqual([]);
  });

  it("CARRY_ALL: moves the old balance into the new cycle with equal and opposite rows", () => {
    const result = run({ categoryChangeBalance: "CARRY_ALL" });
    expect(result.entries).toEqual([
      ...natsCredits,
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-03-01", creditKey: "C:out:2027-03-01", note: null },
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: 30, effectiveOn: "2027-09-01", cycleStart: "2027-09-01", creditKey: "C:in:2027-03-01", note: null },
      permFirst,
    ]);
    expect(result.awaiting).toEqual([]);
  });

  it("CARRY_ALL: carries up to the new category's maxBalance and lapses the rest (Review Focus 5)", () => {
    const result = run({ categoryChangeBalance: "CARRY_ALL" }, [[CL, rule({ daysPerYear: 12, maxBalance: 2 })]]);
    expect(result.entries).toEqual([
      ...natsCredits,
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: -20, effectiveOn: "2027-08-31", cycleStart: "2027-03-01", creditKey: "C:out:2027-03-01", note: null },
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: 20, effectiveOn: "2027-09-01", cycleStart: "2027-09-01", creditKey: "C:in:2027-03-01", note: "capped at 2" },
      { leaveTypeId: CL, entryKind: "LAPSE", days: -10, effectiveOn: "2027-08-31", cycleStart: "2027-03-01", creditKey: "L:2027-03-01", note: null },
    ]);
    // the carried 2.0 already fills the new cap, so the 1 September credit does not fit
    expect(result.skipped).toEqual([{ leaveTypeId: CL, reason: "AT_MAX_BALANCE", onDate: "2027-09-01" }]);
  });

  it("CARRY_ALL: carries everything, uncapped, into a type the new category does not allow", () => {
    const result = run({ categoryChangeBalance: "CARRY_ALL" }, []);
    expect(result.entries).toEqual([
      ...natsCredits,
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: -30, effectiveOn: "2027-08-31", cycleStart: "2027-03-01", creditKey: "C:out:2027-03-01", note: null },
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", days: 30, effectiveOn: "2027-09-01", cycleStart: "2027-09-01", creditKey: "C:in:2027-03-01", note: null },
    ]);
    expect(result.skipped).toEqual([{ leaveTypeId: CL, reason: "CATEGORY_NOT_ALLOWED", onDate: "2027-09-01" }]);
  });

  it("CONTINUE: one segment, no awaiting, the month count carries on and only the rate changes", () => {
    const result = plan({
      startedOn: "2027-03-01",
      asOf: "2027-10-15",
      terms,
      rules: rulesOf([
        [NATS, [[CL, rule({ daysPerYear: 6 })]]],
        [PERM, [[CL, rule({ daysPerYear: 12 })]]],
      ]),
      policy: { categoryChangeYear: "CONTINUE" },
    });
    expect(result.entries).toEqual([
      ...natsCredits,
      credit("2027-09-01", "2027-03-01", 7, 10),
      credit("2027-10-01", "2027-03-01", 8, 10),
    ]);
    expect(result.awaiting).toEqual([]);
  });
});

describe("planPosting - YEARLY and ON_COMPLETION", () => {
  it("YEARLY credits the full days on the part-year first cycle start and on each new cycle", () => {
    const result = plan({
      startedOn: "2027-06-15",
      asOf: "2028-01-01",
      rules: rulesOf([[PERM, [[CNFL, rule({ daysPerYear: 7, creditMode: "YEARLY" })]]]]),
      leaveTypes: new Map([[CNFL, type({ code: "CNFL" })]]),
    });
    expect(result.entries).toEqual([
      { leaveTypeId: CNFL, entryKind: "CREDIT", days: 70, effectiveOn: "2027-06-15", cycleStart: "2027-06-15", creditKey: "Y:2027-06-15", note: null },
      { leaveTypeId: CNFL, entryKind: "LAPSE", days: -70, effectiveOn: "2027-12-31", cycleStart: "2027-06-15", creditKey: "L:2027-06-15", note: null },
      { leaveTypeId: CNFL, entryKind: "CREDIT", days: 70, effectiveOn: "2028-01-01", cycleStart: "2028-01-01", creditKey: "Y:2028-01-01", note: null },
    ]);
  });

  const onCompletion = (minServiceMonths, asOf) =>
    plan({
      startedOn: "2027-02-10",
      asOf,
      rules: rulesOf([[PERM, [[EL, rule({ daysPerYear: 15, creditMode: "ON_COMPLETION", minServiceMonths, lapsesAtYearEnd: false })]]]]),
      leaveTypes: new Map([[EL, type({ code: "EL" })]]),
    });

  it("ON_COMPLETION with 12 months' minimum service credits on the first anniversary only", () => {
    const result = onCompletion(12, "2029-01-01");
    expect(result.entries).toEqual([
      { leaveTypeId: EL, entryKind: "CREDIT", days: 150, effectiveOn: "2028-02-10", cycleStart: "2028-01-01", creditKey: "Y:2028-02-10", note: null },
    ]);
    expect(result.skipped).toEqual([]);
  });

  it("ON_COMPLETION skips an anniversary before the minimum service", () => {
    const result = onCompletion(24, "2029-03-01");
    expect(result.entries).toEqual([
      { leaveTypeId: EL, entryKind: "CREDIT", days: 150, effectiveOn: "2029-02-10", cycleStart: "2029-01-01", creditKey: "Y:2029-02-10", note: null },
    ]);
    expect(result.skipped).toEqual([{ leaveTypeId: EL, reason: "BELOW_MIN_SERVICE", onDate: "2028-02-10" }]);
  });
});

describe("planPosting - gates", () => {
  const gate = (ruleOverrides, typeOverrides, person) =>
    plan({
      startedOn: "2027-02-01",
      asOf: "2027-03-01",
      rules: rulesOf([[PERM, [[ML, rule(ruleOverrides)]]]]),
      leaveTypes: new Map([[ML, type({ code: "X", ...typeOverrides })]]),
      person,
    });
  const skippedOnly = (reason) => ({ entries: [], skipped: [{ leaveTypeId: ML, reason, onDate: "2027-02-01" }], awaiting: [] });

  it("PER_OCCASION and NONE are not credit modes", () => {
    expect(gate({ creditMode: "PER_OCCASION" }, {})).toEqual(skippedOnly("NOT_A_CREDIT_MODE"));
    expect(gate({ creditMode: "NONE" }, {})).toEqual(skippedOnly("NOT_A_CREDIT_MODE"));
  });

  it("an ESI-excluded rule credits nothing for an ESI person and never returns the flag", () => {
    const result = gate({ excludesEsi: true }, {}, { gender: "FEMALE", isEsi: true });
    expect(result).toEqual(skippedOnly("ESI_EXCLUDED"));
    expect(JSON.stringify(result)).not.toContain("isEsi");
    expect(gate({ excludesEsi: true }, {}, { gender: "FEMALE", isEsi: false }).entries).toHaveLength(2);
  });

  it("a women-only type is not credited to a man", () => {
    expect(gate({}, { genderRestriction: "FEMALE" }, { gender: "MALE", isEsi: false })).toEqual(skippedOnly("GENDER"));
    expect(gate({}, { genderRestriction: "FEMALE" }, { gender: "FEMALE", isEsi: false }).entries).toHaveLength(2);
  });

  it("a doctors-only type is never credited (no doctor flag yet)", () => {
    expect(gate({}, { doctorsOnly: true })).toEqual(skippedOnly("DOCTORS_ONLY"));
  });

  it("an inactive type is skipped without a date", () => {
    expect(gate({}, { isActive: false })).toEqual({ entries: [], skipped: [{ leaveTypeId: ML, reason: "INACTIVE_TYPE", onDate: null }], awaiting: [] });
  });

  it("cuts a credit to the cap and notes it; a full balance is skipped", () => {
    const ledger = [{ leaveTypeId: CL, entryKind: "OPENING", creditKey: "OPENING", days: 235, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" }];
    const rules = rulesOf([[PERM, [[CL, rule({ maxBalance: 24 })]]]]);
    const jan = plan({ startedOn: "2026-01-15", asOf: "2027-01-20", rules, ledger });
    expect(jan).toEqual({ entries: [credit("2027-01-15", "2027-01-01", 1, 5, CL, "capped at 24")], skipped: [], awaiting: [] });

    const feb = plan({ startedOn: "2026-01-15", asOf: "2027-02-20", rules, ledger });
    expect(feb.entries).toEqual(jan.entries);
    expect(feb.skipped).toEqual([{ leaveTypeId: CL, reason: "AT_MAX_BALANCE", onDate: "2027-02-15" }]);
  });

  it("caps each credit against the balance as of its date, so the total does not depend on when HR runs", () => {
    const opening = { leaveTypeId: CL, entryKind: "OPENING", creditKey: "OPENING", days: 235, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" };
    const adjustment = { leaveTypeId: CL, entryKind: "ADJUSTMENT", creditKey: null, days: -50, effectiveOn: "2027-02-10", cycleStart: "2027-01-01" };
    const rules = rulesOf([[PERM, [[CL, rule({ maxBalance: 24 })]]]]);
    const expected = [credit("2027-01-15", "2027-01-01", 1, 5, CL, "capped at 24"), credit("2027-02-15", "2027-01-01", 2, 10)];

    // Run A: January run, then the -5.0 adjustment, then a February run.
    const january = plan({ startedOn: "2026-01-15", asOf: "2027-01-20", rules, ledger: [opening] });
    const februaryA = plan({ startedOn: "2026-01-15", asOf: "2027-02-20", rules, ledger: [opening, ...january.entries.map(toLedger), adjustment] });
    // Run B: the first run is in February, with the adjustment already in the ledger.
    const februaryB = plan({ startedOn: "2026-01-15", asOf: "2027-02-20", rules, ledger: [opening, adjustment] });

    expect([...january.entries, ...februaryA.entries]).toEqual(expected);
    expect(februaryB.entries).toEqual(expected);
  });
});

describe("planPosting - ledger out of step with the terms (LEDGER_OUT_OF_STEP)", () => {
  // CL on the common date, joined 2020-03-15: January..March 2027 are posted as M:2027-01-01:1..3 (the 15th of each month).
  const startedOn = "2020-03-15";
  const asOf = "2027-03-20";
  const posted = [credit("2027-01-15", "2027-01-01", 1), credit("2027-02-15", "2027-01-01", 2), credit("2027-03-15", "2027-01-01", 3)];

  it("the common-date plan gives exactly those three keys (the starting point)", () => {
    expect(plan({ startedOn, asOf })).toEqual({ entries: posted, skipped: [], awaiting: [] });
  });

  it("a re-plan with the same layout is unaffected: the posted months are already credited, nothing new", () => {
    expect(plan({ startedOn, asOf, ledger: posted.map(toLedger) })).toEqual({
      entries: [],
      skipped: [{ leaveTypeId: CL, reason: "ALREADY_CREDITED", onDate: "2027-01-15" }],
      awaiting: [],
    });
  });

  it("after CL is switched to the service year, plans nothing for CL (no re-credit under new keys, no lapse) and says why", () => {
    // Without the safety net the re-run would post M:2026-03-15:11, M:2026-03-15:12, M:2027-03-15:1 (3 days more) and lapse the
    // service year ending 2027-03-14, while the three old rows (cycle 2027-01-01) would never lapse.
    const result = plan({ startedOn, asOf, leaveTypes: new Map([[CL, type({ yearBasis: "SERVICE_YEAR" })]]), ledger: posted.map(toLedger) });
    expect(result).toEqual({ entries: [], skipped: [{ leaveTypeId: CL, reason: "LEDGER_OUT_OF_STEP", onDate: null }], awaiting: [] });
  });

  it("freezes only the type that is out of step; another type is still credited", () => {
    const result = plan({
      startedOn,
      asOf,
      rules: rulesOf([[PERM, [[CL, rule()], [AL, rule()]]]]),
      leaveTypes: new Map([
        [CL, type({ yearBasis: "SERVICE_YEAR" })],
        [AL, type({ code: "AL" })],
      ]),
      ledger: posted.map(toLedger),
    });
    expect(result.entries).toEqual([
      credit("2027-01-15", "2027-01-01", 1, 10, AL),
      credit("2027-02-15", "2027-01-01", 2, 10, AL),
      credit("2027-03-15", "2027-01-01", 3, 10, AL),
    ]);
    expect(result.skipped).toEqual([{ leaveTypeId: CL, reason: "LEDGER_OUT_OF_STEP", onDate: null }]);
  });

  it("does not flag a posted credit dated after the employment end (a corrected leaving date)", () => {
    const late = credit("2027-06-10", "2027-01-10", 6); // posted before the leaving date was corrected to 2027-05-10
    const result = plan({ startedOn: "2027-01-10", endedOn: "2027-05-10", asOf: "2027-08-01", ledger: [toLedger(late)] });
    expect(result).toEqual({ entries: [1, 2, 3, 4, 5].map((k) => credit(`2027-0${k}-10`, "2027-01-10", k)), skipped: [], awaiting: [] });
  });

  it("does not flag opening, adjustment, lapse or carry-forward rows whatever their key", () => {
    const ledger = [
      { leaveTypeId: CL, entryKind: "OPENING", creditKey: "OPENING", days: 20, effectiveOn: "2026-12-31", cycleStart: "2027-01-01" },
      { leaveTypeId: CL, entryKind: "ADJUSTMENT", creditKey: null, days: 5, effectiveOn: "2027-02-01", cycleStart: "2027-01-01" },
      { leaveTypeId: CL, entryKind: "CARRY_FORWARD", creditKey: "C:in:2026-06-01", days: 10, effectiveOn: "2027-02-02", cycleStart: "2027-01-01" },
    ];
    expect(plan({ startedOn, asOf, ledger })).toEqual({ entries: posted, skipped: [], awaiting: [] });
  });
});

describe("planPosting - input guard", () => {
  const base = { startedOn: "2027-01-10", asOf: "2027-02-15" };
  const row = (patch) => ({ leaveTypeId: CL, entryKind: "ADJUSTMENT", creditKey: null, days: 10, effectiveOn: "2027-01-20", cycleStart: "2027-01-10", ...patch });

  it("throws on a ledger cycleStart that is a Date object", () => {
    expect(() => plan({ ...base, ledger: [row({ cycleStart: new Date("2027-01-10T00:00:00Z") })] })).toThrow("ledger[0].cycleStart");
  });

  it("throws on ledger days given as a decimal string", () => {
    expect(() => plan({ ...base, ledger: [row({ days: "1.0" })] })).toThrow("ledger[0].days");
  });

  it("throws on a non-string creditKey, a Date asOf and a Date term start", () => {
    expect(() => plan({ ...base, ledger: [row({ creditKey: 5 })] })).toThrow("ledger[0].creditKey");
    expect(() => plan({ ...base, asOf: new Date("2027-02-15T00:00:00Z") })).toThrow("asOf");
    expect(() => plan({ ...base, terms: [{ startOn: new Date("2027-01-10T00:00:00Z"), categoryId: PERM }] })).toThrow("terms[0].startOn");
  });

  it("leaves valid input unaffected", () => {
    const result = plan({ ...base, ledger: [row({})] });
    expect(result.entries).toEqual([credit("2027-01-10", "2027-01-10", 1), credit("2027-02-10", "2027-01-10", 2)]);
  });
});

describe("planPosting - bounds (Review Focus 4)", () => {
  it("plans nothing for an asOf before the joining date", () => {
    expect(plan({ startedOn: "2027-05-01", asOf: "2027-04-30" })).toEqual(EMPTY);
  });

  it("plans nothing for an asOf before the accrual start", () => {
    expect(plan({ startedOn: "2026-03-20", asOf: "2026-12-31" })).toEqual(EMPTY);
  });

  it("credits nothing after the employment end and never lapses its cut cycle", () => {
    const result = plan({ startedOn: "2027-01-10", endedOn: "2027-05-10", asOf: "2027-08-01" });
    expect(result.entries).toEqual([1, 2, 3, 4, 5].map((k) => credit(`2027-0${k}-10`, "2027-01-10", k)));
    expect(result.awaiting).toEqual([]);
  });

  it("a category with no rules skips every type as CATEGORY_NOT_ALLOWED without throwing", () => {
    const leaveTypes = new Map([
      [CL, type()],
      [AL, type({ code: "AL", yearBasis: "SERVICE_YEAR" })],
    ]);
    const expected = {
      entries: [],
      skipped: [
        { leaveTypeId: CL, reason: "CATEGORY_NOT_ALLOWED", onDate: "2027-02-01" },
        { leaveTypeId: AL, reason: "CATEGORY_NOT_ALLOWED", onDate: "2027-02-01" },
      ],
      awaiting: [],
    };
    expect(plan({ startedOn: "2027-02-01", asOf: "2027-03-01", terms: [{ startOn: "2027-02-01", categoryId: EMPTY_CATEGORY }], leaveTypes })).toEqual(expected);
    expect(plan({ startedOn: "2027-02-01", asOf: "2027-03-01", terms: [], leaveTypes })).toEqual(expected);
  });

  it("a negative ADJUSTMENT never produces a LAPSE", () => {
    const ledger = [{ leaveTypeId: CL, entryKind: "ADJUSTMENT", creditKey: null, days: -20, effectiveOn: "2027-12-10", cycleStart: "2027-12-01" }];
    const result = plan({ startedOn: "2027-12-01", asOf: "2028-01-05", ledger });
    expect(result.entries).toEqual([credit("2027-12-01", "2027-12-01", 1), credit("2028-01-01", "2028-01-01", 1)]);
    expect(result.entries.some((e) => e.entryKind === "LAPSE")).toBe(false);
  });
});
