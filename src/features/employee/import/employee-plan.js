// Turns ONE legacy InteliQo person into a plan for CHAMS: the person, the employment (Emp ID), the ordered terms (Emp Nos) with
// category, dates, placement and probation, and a map of every number the person ever held. Pure: no I/O, no clock (`today` is an
// argument). Anything that does not add up becomes an issue; a BLOCKING issue means HR must decide before the person loads.
import { buildChain } from "./chain.js";
import { categoryRule, cleanEmail, cleanMobile, cleanPersonName, endReasonFor } from "./employee-map.js";
import { addDays, closeReasonFor, dayBefore, daysBetween, needsProbation } from "../rules/termRules.js";

const OVERLAP_TRIM_DAYS = 31; // R1: an overlap up to this long is boundary noise between two numbers
const GAP_BLOCK_DAYS = 365; // R4: a longer gap needs a person to look at it
const STAGES = ["NATS", "TRAINEE", "CONTRACT", "PERMANENT", "POST_RETIREMENT"];
const STAGE_BY_LABEL = { "apprentice - nats": "NATS", nats: "NATS", trainee: "TRAINEE", contract: "CONTRACT", permanent: "PERMANENT", "post-retirement contract": "POST_RETIREMENT", "post retirement contract": "POST_RETIREMENT" };
const earlier = (a, b) => (a && b ? (a < b ? a : b) : (a ?? b));
const later = (a, b) => (a && b ? (a > b ? a : b) : (a ?? b));
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const flagOn = (v) => Number(v) > 0;

// A stage typed by HR: the code, or the label as shown ("Contract", "Apprentice - NATS"). null = not given; undefined = not valid.
export function normalizeStage(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const code = text.toUpperCase().replace(/[\s-]+/g, "_");
  if (STAGES.includes(code)) return code;
  return STAGE_BY_LABEL[text.toLowerCase()];
}

// HR's answer for a blocked person: [{ empNo, stage, termStart, termEnd }]. Returns the cleaned, ordered terms, or a problem.
export function validateDecision(rows, currentNo) {
  if (!Array.isArray(rows) || rows.length === 0) return { problem: "empty" };
  const terms = [];
  for (const r of rows) {
    const empNo = Number(r.empNo);
    const stage = normalizeStage(r.stage);
    if (!Number.isInteger(empNo) || empNo <= 0) return { problem: "number" };
    if (!isDay(r.termStart)) return { problem: "start_date" };
    if (r.termEnd !== null && r.termEnd !== undefined && r.termEnd !== "" && !isDay(r.termEnd)) return { problem: "end_date" };
    if (stage === undefined) return { problem: "stage" };
    terms.push({ empNo, stage, firstDate: r.termStart, lastDate: r.termEnd || null });
  }
  terms.sort((a, b) => a.firstDate.localeCompare(b.firstDate));
  if (new Set(terms.map((t) => t.empNo)).size !== terms.length) return { problem: "duplicate_number" };
  if (!terms.some((t) => t.empNo === Number(currentNo))) return { problem: "current_number_missing" };
  for (let i = 0; i < terms.length; i += 1) {
    const t = terms[i];
    if (t.lastDate && t.lastDate < t.firstDate) return { problem: "end_before_start" };
    if (i < terms.length - 1) {
      if (!t.lastDate) return { problem: "end_date" };
      if (t.lastDate >= terms[i + 1].firstDate) return { problem: "overlap" };
    }
  }
  return { terms };
}

// source = { master, contracts, logs, activity, inactive }
//   master: { emId, emNo, name, mobile, email, status, doj, actualDoj, retirementDate, contractEnd, probEnd, confEnd, probationStatus,
//             category, branch, deptId, sectId, desgId, institutionTypeId, resignStatus, resignDate, absentStatus, absentDate }
//   contracts: [{ empNo, start, end }]  logs: [{ empNo, doj }]  activity: [{ source, empNo, firstDate, lastDate }]
//   inactive: { resignDate, resignStatus, absentDate } | null
// decisions = { chain: [{ empNo, stage, termStart, termEnd }] | null } (HR's answer for a blocked person)
export function planEmployee(source, decisions, today) {
  const { master, contracts = [], logs = [], activity = [], inactive = null } = source;
  const issues = [];
  const blocking = [];
  const flag = (code) => issues.includes(code) || issues.push(code);
  const block = (code) => blocking.includes(code) || blocking.push(code);

  const category = categoryRule(master.category, { hasContractRecord: contracts.length > 0 });
  if (category.excluded) return { skip: category.reason, issues: category.unknown ? ["unknown_category"] : [], blocking: category.unknown ? ["unknown_category"] : [] };
  if (category.inferred) flag(category.inferred);

  const fullName = cleanPersonName(master.name);
  if (!fullName) block("name_empty");
  else if (fullName.length > 150) block("name_too_long");
  const mobileNo = cleanMobile(master.mobile);
  if (String(master.mobile ?? "").trim() && !mobileNo) flag("mobile_invalid");
  const email = cleanEmail(master.email);
  if (String(master.email ?? "").trim() && !email) flag("email_invalid");

  const resignDate = inactive?.resignDate ?? master.resignDate ?? null;
  const absentDate = inactive?.absentDate ?? master.absentDate ?? null;
  const startCandidate = master.actualDoj ?? master.doj ?? null;
  // Marked active although a resignation date exists: blocked until HR answers (a chain decision). With an answer, the resignation
  // is taken as true and the person is loaded as having left.
  const resignedWhileActive = Number(master.status) === 1 && resignDate && resignDate <= today;
  const hasDecision = decisions?.chain !== undefined && decisions?.chain !== null;
  if (resignedWhileActive && !hasDecision) block("status_active_but_resigned");
  if (resignedWhileActive && hasDecision) flag("active_but_resigned_taken_as_left");
  const active = Number(master.status) === 1 && !(resignedWhileActive && hasDecision);
  if (startCandidate && startCandidate > today) flag("doj_in_future");
  if (master.retirementDate && startCandidate && master.retirementDate < startCandidate) flag("retirement_before_joining");

  // ---- the chain of numbers ----
  const built = buildChain({ current: { empNo: master.emNo, doj: master.doj }, contracts, logs, activity });
  const numbers = [];
  let chain;
  if (decisions?.chain !== undefined && decisions?.chain !== null) {
    const checked = validateDecision(decisions.chain, master.emNo);
    if (checked.problem) {
      block("decision_invalid");
      return { issues, blocking };
    }
    flag("chain_from_decision");
    chain = checked.terms.map((t) => ({ ...t, sources: ["decision"] }));
    // numbers seen in the evidence that HR left out of the chain are not lost: they stay in the number map without a term
    for (const t of built.terms) if (!chain.some((c) => c.empNo === t.empNo)) numbers.push({ legacyEmNo: t.empNo, termIndex: null, evidence: `unplaced_by_decision ${t.sources.join(" ")}` });
  } else {
    for (const issue of built.issues) if (issue === "current_no_missing_from_contracts" || issue === "current_no_has_no_activity") flag(issue);
    chain = built.terms.map((t) => ({ ...t }));
    for (const t of chain) if (t.sources.length && t.sources.every((s) => s !== "contract" && s !== "log" && s !== "master")) flag("term_from_activity");
    // the current number needs a start: the joining date when nothing else says
    const current = chain.find((t) => t.empNo === Number(master.emNo));
    if (current && !current.firstDate) current.firstDate = startCandidate;
    for (const t of chain) if (!t.firstDate) block("term_without_dates");
    if (!chain.some((t) => t.empNo === Number(master.emNo))) block("current_number_missing");
    chain.sort((a, b) => (a.firstDate ?? "9999").localeCompare(b.firstDate ?? "9999") || a.empNo - b.empNo);
    for (let i = 1; i < chain.length; i += 1) {
      const a = chain[i - 1];
      const b = chain[i];
      if (!a.firstDate || !b.firstDate) continue;
      if (a.lastDate && a.lastDate > b.firstDate) {
        if (daysBetween(b.firstDate, a.lastDate) <= OVERLAP_TRIM_DAYS) {
          a.lastDate = dayBefore(b.firstDate); // R1
          flag("overlap_trimmed");
        } else block("overlap_over_31_days");
      } else if (a.lastDate && daysBetween(a.lastDate, b.firstDate) > GAP_BLOCK_DAYS) block("gap_over_365_days");
    }
  }

  // ---- employment ----
  // Only attendance (punches) may move the start before the recorded joining date: a duty PLAN or a wage entry date is not work done.
  const firstPunch = activity.filter((a) => a.source === "punch_master" && a.firstDate).map((a) => a.firstDate).sort()[0] ?? null;
  const firstStart = chain[0]?.firstDate ?? null;
  if (startCandidate && firstPunch && startCandidate > firstPunch) flag("doj_after_first_activity");
  const startedOn = startCandidate ? earlier(startCandidate, firstPunch) : (firstStart ?? firstPunch);
  if (!startedOn) block("employment_without_start");
  // Without dates the terms cannot be worked out: report the person as blocked (HR decides) instead of guessing.
  if (["term_without_dates", "employment_without_start", "current_number_missing"].some((code) => blocking.includes(code))) return { issues, blocking };

  let endedOn = null;
  let endReason = null;
  if (!active) {
    const lastSeen = chain.reduce((acc, t) => later(acc, t.lastDate), null);
    if (!resignDate && !absentDate) flag("status_left_without_date");
    endedOn = resignDate ?? absentDate ?? lastSeen ?? null;
    if (!endedOn) { flag("end_date_missing"); endedOn = startedOn; }
    if (startedOn && endedOn && endedOn < startedOn) { flag("doj_after_end"); endedOn = startedOn; }
    // a retirement date before the joining date is known to be wrong data (flagged above): it is not used to call someone retired
    const retirementDate = master.retirementDate && startedOn && master.retirementDate >= startedOn ? master.retirementDate : null;
    endReason = endReasonFor({ resignStatus: inactive?.resignStatus ?? master.resignStatus, unauthorisedAbsent: Boolean(absentDate) || flagOn(master.absentStatus), retirementDate, endDate: endedOn });
    if (endReason === "OTHER") flag("end_reason_unknown");
  }

  // ---- terms ----
  const placement = { branch: master.branch, deptId: master.deptId ?? null, sectId: master.sectId ?? null, desgId: master.desgId ?? null, institutionTypeId: master.institutionTypeId ?? null };
  const contractNos = new Set(contracts.map((c) => Number(c.empNo)));
  const lastIndex = chain.length - 1;
  const terms = chain.map((t, i) => {
    const isLast = i === lastIndex;
    let stage = t.stage ?? (isLast ? category.stage : null);
    if (!stage) {
      if (contractNos.has(t.empNo)) stage = "CONTRACT";
      else {
        flag("earlier_term_category_inferred");
        const months = t.firstDate && t.lastDate ? daysBetween(t.firstDate, t.lastDate) / 30.4375 : null;
        if (category.stage === "NATS" || category.stage === "TRAINEE") stage = category.stage;
        else stage = i === 0 && months !== null && months <= 12.5 && (category.stage === "CONTRACT" || category.stage === "PERMANENT") ? "TRAINEE" : "CONTRACT";
      }
    }
    return { employeeNo: t.empNo, stage, termStart: i === 0 ? (startedOn ?? t.firstDate) : t.firstDate, termEnd: null, status: "CLOSED", closedReason: null, previousIndex: i === 0 ? null : i - 1, placement, probation: null, legacyCategory: isLast ? master.category : null };
  });
  terms.forEach((term, i) => {
    const next = terms[i + 1];
    if (next) {
      term.termEnd = chain[i].lastDate && chain[i].lastDate < next.termStart ? chain[i].lastDate : dayBefore(next.termStart);
      term.closedReason = term.stage === "TRAINEE" || term.stage === "NATS" ? "COMPLETED" : closeReasonFor(term.stage, next.stage);
    } else if (active) {
      term.status = "ACTIVE";
      term.termEnd = term.stage === "CONTRACT" || term.stage === "NATS" || term.stage === "TRAINEE" ? (master.contractEnd ?? null) : null;
      if (term.termEnd && term.termEnd < term.termStart) {
        flag("contract_end_before_start");
        term.termEnd = null;
      }
    } else {
      term.status = "LEFT";
      term.termEnd = endedOn;
    }
  });
  // a term that ends before it starts, or an employment that ends before its last term starts, is bad data HR must look at
  if (terms.some((t) => t.status !== "ACTIVE" && t.termEnd && t.termEnd < t.termStart)) block("term_empty");
  const lastTerm = terms[terms.length - 1];
  if (endedOn && lastTerm && endedOn < lastTerm.termStart) block("end_before_last_term");
  if (blocking.includes("term_empty") || blocking.includes("end_before_last_term")) return { issues, blocking };

  // ---- probation: the term that starts the employment or follows training, and only while it still matters ----
  const candidate = terms[terms.length - 1];
  const previousStage = terms.length > 1 ? terms[terms.length - 2].stage : null;
  if (candidate && candidate.status === "ACTIVE" && needsProbation({ category: { hasProbation: candidate.stage === "CONTRACT" || candidate.stage === "PERMANENT" }, previousStage })) {
    const within = candidate.termStart && today <= addDays(candidate.termStart, 179);
    const confirmed = master.confEnd && master.confEnd <= today && candidate.termStart && master.confEnd >= candidate.termStart;
    if (confirmed) candidate.probation = { startedOn: candidate.termStart, confirmedOn: master.confEnd };
    else if ((Number(master.probationStatus) === 1 && master.probEnd && master.probEnd >= today) || within) candidate.probation = { startedOn: candidate.termStart, confirmedOn: null };
  }

  for (let i = 0; i < chain.length; i += 1) numbers.splice(i, 0, { legacyEmNo: chain[i].empNo, termIndex: i, evidence: chain[i].sources.join(" ") });
  const plan = {
    person: { fullName, mobileNo, email },
    employment: { empId: Number(master.emId), startedOn, endedOn, endReason },
    terms,
    numbers,
  };
  return { plan, issues, blocking };
}
