// Rebuilds the chain of Emp Nos of ONE person from the legacy InteliQo data, and finds people who may have been rehired.
// Pure: no I/O. Dates are "YYYY-MM-DD" text. In InteliQo the master row holds only the CURRENT em_no (a change overwrote it),
// so the older numbers are recovered from three kinds of evidence: the contract terms, the log snapshots, and the first / last
// day each number shows up in daily data (punches, duty plans, wages, leave). Anything that does not add up becomes an issue
// for HR to confirm; nothing is guessed silently.
import { dedupeKey } from "../../hr-master/import/clean.js";

const MS_DAY = 86_400_000;
const days = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_DAY);
const earliest = (list) => list.filter(Boolean).sort()[0] ?? null;
const latest = (list) => list.filter(Boolean).sort().at(-1) ?? null;

export const CHAIN_ISSUES = [
  "current_no_missing_from_contracts",
  "number_only_in_activity",
  "overlapping_terms",
  "gap_over_365_days",
  "current_no_has_no_activity",
  "doj_after_first_activity",
];

// sources = {
//   current:   { empNo, doj },
//   contracts: [{ empNo, start, end }],
//   logs:      [{ empNo, doj }],
//   activity:  [{ source, empNo, firstDate, lastDate }],
// }
export function buildChain({ current, contracts = [], logs = [], activity = [] }) {
  const byNo = new Map();
  const touch = (empNo) => {
    const key = String(empNo);
    if (!byNo.has(key)) byNo.set(key, { empNo: Number(empNo), starts: [], ends: [], activityFirst: [], activityLast: [], sources: new Set() });
    return byNo.get(key);
  };
  touch(current.empNo).sources.add("master");
  // Emp No 0 (or blank / negative) is a placeholder in the legacy daily tables, never a real number: it must not become a term.
  const real = (n) => Number.isInteger(Number(n)) && Number(n) > 0;
  contracts = contracts.filter((c) => real(c.empNo));
  logs = logs.filter((l) => real(l.empNo));
  activity = activity.filter((a) => real(a.empNo));
  for (const c of contracts) {
    const t = touch(c.empNo);
    t.sources.add("contract");
    t.starts.push(c.start);
    t.ends.push(c.end);
  }
  for (const l of logs) {
    const t = touch(l.empNo);
    t.sources.add("log");
    t.starts.push(l.doj);
  }
  for (const a of activity) {
    const t = touch(a.empNo);
    t.sources.add(a.source);
    t.activityFirst.push(a.firstDate);
    t.activityLast.push(a.lastDate);
  }

  const terms = [...byNo.values()]
    .map((t) => ({
      empNo: t.empNo,
      firstDate: earliest([...t.starts, ...t.activityFirst]),
      lastDate: latest([...t.ends, ...t.activityLast]),
      sources: [...t.sources].sort(),
      hasActivity: t.activityFirst.length > 0,
    }))
    .sort((a, b) => (a.firstDate ?? "9999").localeCompare(b.firstDate ?? "9999") || a.empNo - b.empNo);

  const issues = new Set();
  const inContractsOrLogs = new Set([...contracts, ...logs].map((x) => String(x.empNo)));
  if (contracts.length > 0 && !contracts.some((c) => String(c.empNo) === String(current.empNo))) issues.add("current_no_missing_from_contracts");
  for (const t of terms) if (String(t.empNo) !== String(current.empNo) && !inContractsOrLogs.has(String(t.empNo))) issues.add("number_only_in_activity");
  for (let i = 1; i < terms.length; i += 1) {
    const a = terms[i - 1];
    const b = terms[i];
    if (a.lastDate && b.firstDate) {
      if (a.lastDate > b.firstDate) issues.add("overlapping_terms");
      else if (days(a.lastDate, b.firstDate) > 365) issues.add("gap_over_365_days");
    }
  }
  const now = terms.find((t) => String(t.empNo) === String(current.empNo));
  if (now && !now.hasActivity) issues.add("current_no_has_no_activity");
  if (now && current.doj && now.hasActivity) {
    const firstActivity = earliest(activity.filter((a) => String(a.empNo) === String(current.empNo)).map((a) => a.firstDate));
    if (firstActivity && current.doj > firstActivity) issues.add("doj_after_first_activity");
  }
  return { terms: terms.map(({ hasActivity, ...rest }) => rest), issues: CHAIN_ISSUES.filter((issue) => issues.has(issue)) };
}

// People who appear under two or more em_id with the same name and date of birth: possible rehires, for HR to confirm.
// rows: [{ emId, emNo, name, dob, doj, active }]. Name matching ignores case, spaces and punctuation (the Wave 1 cleaner).
export function groupRehireCandidates(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${dedupeKey(row.name)}|${row.dob ?? ""}`;
    if (!dedupeKey(row.name) || !row.dob) continue;
    if (!groups.has(key)) groups.set(key, { key, members: [] });
    groups.get(key).members.push(row);
  }
  return [...groups.values()].filter((group) => new Set(group.members.map((m) => String(m.emId))).size >= 2);
}
