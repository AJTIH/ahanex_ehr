// Pure accrual planning: turns one employment's terms, the category rules, the policy and the existing ledger into the
// ledger rows that are due as of a date, the credits that were skipped (and why) and the old cycles awaiting HR.
// No I/O, no clock. Dates are "YYYY-MM-DD"; days are INTEGER TENTHS everywhere inside (never float-accumulated).
import { POLICY_DEFAULTS, YEAR_BASIS } from "../constants/leave-balance-constants.js";
import { buildSegments, cycleOn, cyclesOfSegment } from "./cycles.js";
import { addDays, addMonths, compareIso, completedMonths } from "./dates.js";

const CREDITING_MODES = new Set(["MONTHLY", "ON_COMPLETION", "YEARLY"]);
const CREDIT = 0; // event order on the same date: credits first, then the cycle closing on that date
const CLOSE = 1;

const flag = (v) => v === true || Number(v) === 1;
const toTenths = (days) => Math.round(Number(days) * 10);
const formatDays = (tenths) => (tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1));
const halvesUpTo = (yearTenths, k) => Math.round((yearTenths * k) / 60); // round_to_half(days * k / 12), counted in halves
const incrementTenths = (yearTenths, k) => (halvesUpTo(yearTenths, k) - halvesUpTo(yearTenths, k - 1)) * 5;

export function roundToHalf(x) {
  return Math.round(x * 2) / 2;
}

// The monthly credit for the k-th credit date of a cycle: roundToHalf(d*k/12) - roundToHalf(d*(k-1)/12), computed on
// the days in tenths so float noise can never move a half-day tie.
export function monthlyIncrement(daysPerYear, k) {
  const yearTenths = toTenths(daysPerYear);
  return (halvesUpTo(yearTenths, k) - halvesUpTo(yearTenths, k - 1)) / 2;
}

function readPolicy(policy) {
  const out = {};
  for (const [key, fallback] of Object.entries(POLICY_DEFAULTS)) out[key] = policy?.[key] ?? fallback;
  return out;
}

// The category of the term active on `date` (the first term's before any term starts, as buildSegments does).
function categoryResolver(terms) {
  return (date) => {
    let category = terms[0]?.categoryId ?? null;
    for (const term of terms) {
      if (compareIso(term.startOn, date) > 0) break;
      category = term.categoryId;
    }
    return category;
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function requireIso(value, field, { nullable = false } = {}) {
  if (nullable && (value === null || value === undefined)) return;
  if (typeof value !== "string" || !ISO_DATE.test(value)) throw new Error(`planPosting: ${field} must be a "YYYY-MM-DD" string`);
}

// Fails loudly on a shape the pool would give unnormalised (DATE as a JS Date, DECIMAL as a string). The message names
// the field only, never a value.
function assertInput(input, policy) {
  requireIso(input.employment?.startedOn, "employment.startedOn");
  requireIso(input.employment?.endedOn, "employment.endedOn", { nullable: true });
  requireIso(input.asOf, "asOf");
  requireIso(policy.accrualStartDate, "policy.accrualStartDate");
  (input.terms ?? []).forEach((t, i) => requireIso(t?.startOn, `terms[${i}].startOn`));
  (input.ledger ?? []).forEach((r, i) => {
    if (!Number.isSafeInteger(r?.days)) throw new Error(`planPosting: ledger[${i}].days must be an integer number of tenths`);
    requireIso(r.effectiveOn, `ledger[${i}].effectiveOn`);
    requireIso(r.cycleStart, `ledger[${i}].cycleStart`, { nullable: true });
    if (r.creditKey !== null && typeof r.creditKey !== "string") {
      throw new Error(`planPosting: ledger[${i}].creditKey must be a string or null`);
    }
  });
}

// planPosting(input) -> { entries, skipped, awaiting }; see the task brief for the input and output shapes.
export function planPosting(input) {
  const result = { entries: [], skipped: [], awaiting: [] };
  const { employment, rules, leaveTypes, asOf } = input;
  const policy = readPolicy(input.policy);
  assertInput(input, policy);
  const startedOn = employment.startedOn;
  const endedOn = employment.endedOn ?? null;
  if (compareIso(asOf, startedOn) < 0 || compareIso(asOf, policy.accrualStartDate) < 0) return result;

  const terms = [...(input.terms ?? [])].sort((a, b) => compareIso(a.startOn, b.startOn));
  const segments = buildSegments({ startedOn, endedOn, terms, categoryChangeYear: policy.categoryChangeYear });
  const categoryOn = categoryResolver(terms);
  const limit = endedOn && compareIso(endedOn, asOf) < 0 ? endedOn : asOf;
  const ctx = {
    policy,
    segments,
    startedOn,
    endedOn,
    asOf,
    limit,
    person: { gender: input.person?.gender ?? null, esi: flag(input.person?.isEsi) },
    ruleOn: (leaveTypeId, date) => {
      const category = categoryOn(date);
      if (category === null || category === undefined) return null;
      return rules?.get(category)?.get(leaveTypeId) ?? null;
    },
    seenSkips: new Set(),
    result,
  };

  for (const [leaveTypeId, type] of leaveTypes ?? new Map()) planType(ctx, leaveTypeId, type, input.ledger ?? []);
  return result;
}

const SCHEDULED_KEY = /^[MY]:/;

// True when a posted CREDIT row with a scheduled key ("M:" / "Y:") lies inside [max(accrualStart, first candidate date) ..
// limit] (limit = min(asOf, endedOn)) and its key is not among the candidate keys of this run. No candidate -> nothing to plan.
function ledgerOutOfStep(rows, events, accrualStart, limit) {
  const candidates = events.filter((ev) => ev.order === CREDIT);
  if (candidates.length === 0) return false;
  const keys = new Set(candidates.map((ev) => ev.key));
  const firstDate = candidates[0].date; // events are sorted by date
  const from = compareIso(firstDate, accrualStart) > 0 ? firstDate : accrualStart;
  return rows.some(
    (r) =>
      r.entryKind === "CREDIT" &&
      typeof r.creditKey === "string" &&
      SCHEDULED_KEY.test(r.creditKey) &&
      compareIso(r.effectiveOn, from) >= 0 &&
      compareIso(r.effectiveOn, limit) <= 0 &&
      !keys.has(r.creditKey),
  );
}

function planType(ctx, leaveTypeId, type, ledger) {
  const { policy, segments, startedOn, endedOn, asOf, limit, person, ruleOn, result } = ctx;
  const skip = (reason, onDate) => {
    const key = `${leaveTypeId}|${reason}`;
    if (ctx.seenSkips.has(key)) return;
    ctx.seenSkips.add(key);
    result.skipped.push({ leaveTypeId, reason, onDate });
  };
  if (!flag(type.isActive)) {
    skip("INACTIVE_TYPE", null);
    return;
  }

  const basis = type.yearBasis ?? YEAR_BASIS.COMMON_DATE;
  const cycleOptions = { basis, commonYearEnd: policy.commonYearEnd };
  const accrualStart = policy.accrualStartDate;

  // The type's ledger: per-cycle sums, the keys already posted, and the balance AS OF a date for the cap.
  // The cap of a credit dated D counts only rows (ledger and planned in this run) with effectiveOn <= D, so the posted
  // total never depends on when HR runs. An HR_DECIDES balance still awaiting HR stays in that balance, so it counts
  // toward the new category's cap until HR decides (open point).
  const rows = ledger.filter((r) => String(r.leaveTypeId) === String(leaveTypeId));
  const posted = new Set(rows.map((r) => `${r.entryKind}|${r.creditKey}`));
  const planned = [];
  const cycleSums = new Map();
  const countCycle = (days, cycleStart) => {
    if (cycleStart) cycleSums.set(cycleStart, (cycleSums.get(cycleStart) ?? 0) + days);
  };
  for (const r of rows) countCycle(r.days, r.cycleStart ?? null);
  const balanceOn = (date) => {
    let sum = 0;
    for (const r of rows) if (compareIso(r.effectiveOn, date) <= 0) sum += r.days;
    for (const r of planned) if (compareIso(r.effectiveOn, date) <= 0) sum += r.days;
    return sum;
  };

  const add = (row) => {
    result.entries.push({ leaveTypeId, ...row });
    planned.push(row);
    countCycle(row.days, row.cycleStart);
  };

  // 1. Candidate events, then processed in date order (credits before the closure of a cycle ending that day).
  const events = [];
  // S4 applies only to a new joiner's first segment; a segment that begins at a category change always credits on its
  // first day (k=1), as in the spec example "credited at the Permanent rate, starting from month 1".
  const joinerFirstJ = policy.firstCredit === "AFTER_FIRST_MONTH" ? 1 : 0;
  for (const [segmentIndex, segment] of segments.entries()) {
    const firstJ = segmentIndex === 0 ? joinerFirstJ : 0;
    const cycles = cyclesOfSegment(segment, { ...cycleOptions, upTo: limit });
    if (cycles.length === 0) continue;
    const segEnd = segment.end && compareIso(segment.end, limit) < 0 ? segment.end : limit;
    const cycleOf = (d) => cycles.find((c) => compareIso(c.start, d) <= 0 && compareIso(d, c.end) <= 0);

    // Monthly credit dates: anchor + j months (always from the anchor), k = ordinal inside the cycle (dates before the
    // accrual start still count toward k; they are just never posted).
    let counted = null;
    let k = 0;
    for (let j = firstJ; ; j += 1) {
      const date = addMonths(segment.anchor, j);
      if (compareIso(date, segEnd) > 0) break;
      const cycle = cycleOf(date);
      if (!cycle) continue;
      if (cycle.start !== counted) {
        counted = cycle.start;
        k = 0;
      }
      k += 1;
      if (compareIso(date, accrualStart) >= 0) {
        events.push({ date, order: CREDIT, mode: "MONTHLY", k, cycleStart: cycle.start, key: `M:${cycle.start}:${k}` });
      }
    }

    for (const cycle of cycles) {
      // YEARLY: the full days on each cycle start, a part-year first cycle included.
      if (compareIso(cycle.start, accrualStart) >= 0 && compareIso(cycle.start, segEnd) <= 0) {
        events.push({ date: cycle.start, order: CREDIT, mode: "YEARLY", cycleStart: cycle.start, key: `Y:${cycle.start}` });
      }
      // Closures: a finished cycle (end before asOf) that ends by year-end or category change, inside the employment.
      const finished = compareIso(cycle.end, asOf) < 0 && compareIso(cycle.end, accrualStart) >= 0;
      const withinEmployment = !endedOn || compareIso(cycle.end, endedOn) < 0;
      if (finished && withinEmployment && cycle.closedBy !== "EMPLOYMENT_END") {
        events.push({ date: cycle.end, order: CLOSE, cycle });
      }
    }
  }
  // ON_COMPLETION: each service anniversary of the employment start.
  for (let n = 1; ; n += 1) {
    const date = addMonths(startedOn, 12 * n);
    if (compareIso(date, limit) > 0) break;
    if (compareIso(date, accrualStart) < 0) continue;
    const cycle = cycleOn(segments, date, cycleOptions);
    if (cycle) events.push({ date, order: CREDIT, mode: "ON_COMPLETION", cycleStart: cycle.start, key: `Y:${date}` });
  }
  events.sort((a, b) => compareIso(a.date, b.date) || a.order - b.order);

  // Safety net: the credit keys depend on the cycle layout (year basis, common year end, S2, terms, joining date). If the ledger
  // already holds a scheduled credit of this type, dated inside the window this run plans, whose key is not one of today's
  // candidate keys, the layout has changed since it was posted (a back-dated term or a corrected joining date): re-planning
  // would credit the same months again under new keys. Nothing is planned for the type (no credit, lapse or carry) until HR
  // corrects it. Rows after the employment end, before the accrual start or before the first candidate date are not checked,
  // nor are opening, adjustment, lapse or carry-forward rows.
  if (ledgerOutOfStep(rows, events, accrualStart, limit)) {
    skip("LEDGER_OUT_OF_STEP", null);
    return;
  }

  // 2. Credits.
  const credit = (ev) => {
    const rule = ruleOn(leaveTypeId, ev.date);
    if (!rule) return skip("CATEGORY_NOT_ALLOWED", ev.date);
    if (!CREDITING_MODES.has(rule.creditMode)) return skip("NOT_A_CREDIT_MODE", ev.date);
    if (rule.creditMode !== ev.mode) return undefined;
    if (posted.has(`CREDIT|${ev.key}`)) return skip("ALREADY_CREDITED", ev.date);
    if (flag(type.doctorsOnly)) return skip("DOCTORS_ONLY", ev.date);
    const gender = type.genderRestriction;
    if (gender && gender !== "ANY" && person.gender !== gender) return skip("GENDER", ev.date);
    if (flag(rule.excludesEsi) && person.esi) return skip("ESI_EXCLUDED", ev.date);
    if (completedMonths(startedOn, ev.date) < Number(rule.minServiceMonths ?? 0)) return skip("BELOW_MIN_SERVICE", ev.date);

    const yearTenths = toTenths(rule.daysPerYear);
    let days = ev.mode === "MONTHLY" ? incrementTenths(yearTenths, ev.k) : yearTenths;
    if (days <= 0) return undefined;
    let note = null;
    if (rule.maxBalance !== null && rule.maxBalance !== undefined) {
      const cap = toTenths(rule.maxBalance);
      const room = Math.max(0, cap - balanceOn(ev.date));
      if (room === 0) return skip("AT_MAX_BALANCE", ev.date);
      if (days > room) {
        days = room;
        note = `capped at ${formatDays(cap)}`;
      }
    }
    add({ entryKind: "CREDIT", days, effectiveOn: ev.date, cycleStart: ev.cycleStart, creditKey: ev.key, note });
    return undefined;
  };

  // 3. Cycle closures (lapse at year-end; S3 at a category change).
  const close = ({ start, end, closedBy }) => {
    // The rule is that of the category on the cycle's last day. Under CONTINUE (no segment split) a category change to a
    // category without a rule for this type means no rule here, so the old balance is neither lapsed nor carried: it is
    // stranded (kept in the ledger) until HR adjusts it. Known case, no behaviour defined by the spec.
    const rule = ruleOn(leaveTypeId, end);
    if (!rule || !flag(rule.lapsesAtYearEnd)) return;
    if (posted.has(`LAPSE|L:${start}`) || posted.has(`CARRY_FORWARD|C:out:${start}`)) return;
    const remaining = cycleSums.get(start) ?? 0;
    if (remaining <= 0) return;
    const lapse = (tenths) =>
      add({ entryKind: "LAPSE", days: -tenths, effectiveOn: end, cycleStart: start, creditKey: `L:${start}`, note: null });

    if (closedBy !== "CATEGORY_CHANGE" || policy.categoryChangeBalance === "LAPSE_ALL") {
      lapse(remaining);
      return;
    }
    if (policy.categoryChangeBalance !== "CARRY_ALL") {
      result.awaiting.push({ leaveTypeId, cycleStart: start, cycleEnd: end, remainingTenths: remaining });
      return;
    }
    const nextDay = addDays(end, 1);
    const next = cycleOn(segments, nextDay, cycleOptions);
    if (!next) return;
    const newRule = ruleOn(leaveTypeId, nextDay);
    let carry = remaining;
    let note = null;
    if (newRule && newRule.maxBalance !== null && newRule.maxBalance !== undefined) {
      const cap = toTenths(newRule.maxBalance);
      // headroom = cap - (balance as of the carry-in date, before the C:out / C:in pair, without the carried remainder)
      const room = Math.max(0, cap - (balanceOn(nextDay) - remaining));
      if (carry > room) {
        carry = room;
        note = `capped at ${formatDays(cap)}`;
      }
    }
    if (carry > 0) {
      add({ entryKind: "CARRY_FORWARD", days: -carry, effectiveOn: end, cycleStart: start, creditKey: `C:out:${start}`, note: null });
      add({ entryKind: "CARRY_FORWARD", days: carry, effectiveOn: nextDay, cycleStart: next.start, creditKey: `C:in:${start}`, note });
    }
    if (remaining - carry > 0) lapse(remaining - carry);
  };

  for (const ev of events) {
    if (ev.order === CLOSE) close(ev.cycle);
    else credit(ev);
  }
}
