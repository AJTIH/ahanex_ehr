// Pure rules of the employee pay lines (design section 3.3 / 3.4). No I/O, no clock: callers pass `today`.
// An amount is a monthly rupee figure kept as a STRING end to end (DECIMAL(12,2), decimalNumbers: false); every sum is in integer cents.
//
// A line: { id, payHeadId, headName, kind: "EARNING" | "DEDUCTION", isCodeWage, amount, effectiveFrom, effectiveTo, voidedAt }.
// A term: { status, termEnd, leftOn } of the employee row the lines belong to. Dates are 'YYYY-MM-DD' text and compare as strings.

const AMOUNT = /^(\d{1,10})(?:\.(\d{1,2}))?$/;

// "1500.10" -> 150010. null for anything that is not 1 to 10 integer digits with at most 2 decimals, and for zero.
export function toCents(amount) {
  if (typeof amount !== "string") return null;
  const match = AMOUNT.exec(amount.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

// 350030 -> "3500.30" (always two decimals). A negative amount (a net salary whose recoveries exceed the gross) keeps its sign: -5 -> "-0.05".
export function fromCents(cents) {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

// The day a line stops being in force. A term that is no longer ACTIVE ends its lines on its own end (leaving day, else term end),
// whatever `effectiveTo` says: nothing in the renewal or leaving code closes them.
export function readEnd(line, term) {
  if (term.status === "ACTIVE") return line.effectiveTo ?? null;
  const limit = term.leftOn ?? term.termEnd ?? null;
  if (!limit) return line.effectiveTo ?? null;
  if (!line.effectiveTo || line.effectiveTo > limit) return limit;
  return line.effectiveTo;
}

export function isCurrent(line, term, today) {
  if (line.voidedAt || line.effectiveFrom > today) return false;
  const end = readEnd(line, term);
  return end === null || end >= today;
}

export function isUpcoming(line, term, today) {
  return !line.voidedAt && term.status === "ACTIVE" && line.effectiveFrom > today;
}

const byHead = (a, b) => a.headName.localeCompare(b.headName) || a.effectiveFrom.localeCompare(b.effectiveFrom);
const newestFirst = (a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || Number(b.id) - Number(a.id);

// Splits the lines of one term and totals what is in force today: Gross = current earnings, recoveries = current deductions.
export function summarize(lines, term, today) {
  const current = [];
  const upcoming = [];
  const history = [];
  let grossCents = 0;
  let recoveriesCents = 0;
  for (const line of lines) {
    if (isCurrent(line, term, today)) {
      current.push(line);
      if (line.kind === "EARNING") grossCents += toCents(line.amount) ?? 0;
      else recoveriesCents += toCents(line.amount) ?? 0;
    } else if (isUpcoming(line, term, today)) {
      upcoming.push(line);
    } else {
      history.push(line);
    }
  }
  return { current: current.sort(byHead), upcoming: upcoming.sort(byHead), history: history.sort(newestFirst), grossCents, recoveriesCents };
}

// The ids of the latest not-voided line of each head (by start day, then id): the only lines that can be voided as "entered by mistake".
export function latestLineIds(lines) {
  const latest = new Map();
  for (const line of lines) {
    if (line.voidedAt) continue;
    const best = latest.get(line.payHeadId);
    if (!best || line.effectiveFrom > best.effectiveFrom || (line.effectiveFrom === best.effectiveFrom && Number(line.id) > Number(best.id))) latest.set(line.payHeadId, line);
  }
  return new Set([...latest.values()].map((line) => line.id));
}

// The Code on Wages advisory: the share of current earnings that are "wages" (basic, DA, retaining allowance). null when there is no gross.
export function wagesShare(current) {
  let gross = 0;
  let wages = 0;
  for (const line of current) {
    if (line.kind !== "EARNING") continue;
    const cents = toCents(line.amount) ?? 0;
    gross += cents;
    if (line.isCodeWage) wages += cents;
  }
  if (gross === 0) return null;
  return { percent: Math.round((wages * 1000) / gross) / 10, belowHalf: wages * 2 < gross };
}
