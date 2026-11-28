// Read-only extraction of every legacy employee (medi_hrm, PRODUCTION) into per-person IMPORT PLANS, plus the files HR must answer.
// Usage: node scripts/hr-import/extract-employees.mjs
// Needs LEGACY_DB_* in .env (a read-only account) and database/ops/hr-import/org-map.csv. Safety: every statement passes
// assertSelectOnly(), the session is READ ONLY, identifiers are fixed in src/features/employee/import/employee-queries.js.
// The output holds PERSONAL DATA, so it goes only to database/ops/hr-import/private/ and the script refuses to run unless that folder
// is ignored by git. Console output is counts only (never a name, a date of birth or a number).
//   writes:  employee-plans.jsonl        one { emId, plan, issues, blocking } per line
//            blocking.csv                people HR must decide (copy rows to chain-decisions.csv: em_id, seq, em_no, stage, term_start, term_end)
//            rehire-decisions.template.csv   possible rehires (copy to rehire-decisions.csv and fill `decision`: same person / different people)
//            skipped.csv                 people not imported and why
//   reads:   chain-decisions.csv (HR's answers, if present; never overwritten)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { unmappedBranches } from "../../src/features/hr-master/import/structure-map.js";
import { groupRehireCandidates } from "../../src/features/employee/import/chain.js";
import { planEmployee } from "../../src/features/employee/import/employee-plan.js";
import { ACTIVITY_SOURCES, CONTRACTS_SQL, INACTIVE_SQL, LOGS_SQL, MASTER_SQL, activitySql, cleanDay } from "../../src/features/employee/import/employee-queries.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const opsDir = path.join(root, "database", "ops", "hr-import");
const outDir = path.join(opsDir, "private");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}
if (spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  console.error("Refusing to run: database/ops/hr-import/private/ is not ignored by git, and the output contains personal data.");
  process.exit(1);
}

const orgMapRows = parseCsv(await fs.readFile(path.join(opsDir, "org-map.csv"), "utf8").catch(() => {
  console.error("database/ops/hr-import/org-map.csv is missing (columns: branch, organization_code).");
  process.exit(1);
}));
const orgByBranch = new Map(orgMapRows.filter((r) => r.branch && r.organization_code).map((r) => [r.branch.trim(), r.organization_code.trim()]));

// HR's answers for blocked people, if any: em_id -> ordered terms
const decisions = new Map();
try {
  for (const r of parseCsv(await fs.readFile(path.join(outDir, "chain-decisions.csv"), "utf8"))) {
    if (!r.em_id) continue;
    if (!decisions.has(r.em_id)) decisions.set(r.em_id, []);
    decisions.get(r.em_id).push({ seq: Number(r.seq), empNo: Number(r.em_no), stage: String(r.stage ?? "").trim() || null, termStart: cleanDay(r.term_start), termEnd: cleanDay(r.term_end) });
  }
  for (const list of decisions.values()) list.sort((a, b) => a.seq - b.seq);
} catch {
  // no decisions yet
}

const conn = await mysql.createConnection({
  host: LEGACY_DB_HOST,
  port: Number(LEGACY_DB_PORT || 3306),
  user: LEGACY_DB_USER,
  password: LEGACY_DB_PASSWORD,
  database: LEGACY_DB_NAME || "medi_hrm",
  charset: "utf8mb4",
});
async function select(sql) {
  assertSelectOnly(sql);
  const [rows] = await conn.query(sql);
  return rows;
}
const group = (rows, key, map) => {
  const out = new Map();
  for (const row of rows) {
    const k = String(row[key]);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(map(row));
  }
  return out;
};

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });

  const master = await select(MASTER_SQL);
  const contracts = group(await select(CONTRACTS_SQL), "em_id", (r) => ({ empNo: r.em_no, start: cleanDay(r.s), end: cleanDay(r.e) }));
  const logs = group(await select(LOGS_SQL), "em_id", (r) => ({ empNo: r.em_no, doj: cleanDay(r.doj) }));
  const inactive = new Map();
  for (const r of await select(INACTIVE_SQL)) inactive.set(String(r.em_id), { resignDate: cleanDay(r.resign_date), resignStatus: r.resign_status, absentDate: cleanDay(r.absent_date) }); // the latest row wins
  const activity = new Map();
  for (const spec of ACTIVITY_SOURCES) {
    for (const r of await select(activitySql(spec))) {
      const k = String(r.emp_id);
      if (!activity.has(k)) activity.set(k, []);
      activity.get(k).push({ source: spec.source, empNo: r.em_no, firstDate: cleanDay(r.f), lastDate: cleanDay(r.l) });
    }
  }

  const missing = unmappedBranches(master.map((m) => m.branch), orgByBranch);
  if (missing.length) {
    console.error(`Branches without an organization in org-map.csv: ${missing.join(", ")}. Add them and run again.`);
    process.exit(1);
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const lines = [];
  const blockedRows = [];
  const skipped = [];
  const perIssue = {};
  const perOrg = {};
  let planned = 0;
  for (const m of master) {
    const k = String(m.em_id);
    const source = {
      master: {
        emId: m.em_id, emNo: m.em_no, name: m.em_name, mobile: m.em_mobile, email: m.em_email, status: m.em_status, doj: cleanDay(m.doj), actualDoj: cleanDay(m.actual_doj),
        retirementDate: cleanDay(m.retirement_date), contractEnd: cleanDay(m.contract_end), probEnd: cleanDay(m.prob_end), confEnd: cleanDay(m.conf_end),
        probationStatus: m.probation_status, category: m.em_category, branch: m.branch, deptId: m.dept_id, sectId: m.sect_id, desgId: m.desg_id, institutionTypeId: m.institution_type_id,
        resignStatus: m.resign_status, resignDate: cleanDay(m.resign_date), absentStatus: m.absent_status, absentDate: cleanDay(m.absent_date),
      },
      contracts: contracts.get(k) ?? [],
      logs: logs.get(k) ?? [],
      activity: activity.get(k) ?? [],
      inactive: inactive.get(k) ?? null,
    };
    const result = planEmployee(source, decisions.has(k) ? { chain: decisions.get(k) } : null, today);
    if (result.skip) {
      skipped.push({ em_id: m.em_id, reason: result.skip });
      continue;
    }
    planned += 1;
    for (const issue of result.issues) perIssue[issue] = (perIssue[issue] ?? 0) + 1;
    const org = orgByBranch.get(m.branch) ?? "UNMAPPED";
    perOrg[org] ??= { people: 0, active: 0, blocked: 0 };
    perOrg[org].people += 1;
    if (Number(m.em_status) === 1) perOrg[org].active += 1;
    if (result.blocking.length) {
      perOrg[org].blocked += 1;
      const chain = [...source.contracts.map((c) => `${c.empNo}:${c.start ?? ""}..${c.end ?? ""}`), ...source.activity.map((a) => `${a.empNo}@${a.source}:${a.firstDate ?? ""}..${a.lastDate ?? ""}`)].join(" | ");
      blockedRows.push({ em_id: m.em_id, blocking: result.blocking.join(" "), issues: result.issues.join(" "), current_em_no: m.em_no, evidence: chain });
    }
    lines.push(JSON.stringify({ emId: m.em_id, plan: result.plan ?? null, issues: result.issues, blocking: result.blocking }));
  }

  // One Emp No can only belong to one person. A number claimed by two people (an old number guessed from daily data against another
  // person's real number) blocks BOTH until HR decides; the order of the ids must never decide it.
  const owners = new Map();
  for (const line of lines) {
    const entry = JSON.parse(line);
    for (const t of entry.plan?.terms ?? []) owners.set(t.employeeNo, [...(owners.get(t.employeeNo) ?? []), entry.emId]);
  }
  const duplicated = new Set([...owners.values()].filter((ids) => new Set(ids).size > 1).flat());
  if (duplicated.size) {
    for (let i = 0; i < lines.length; i += 1) {
      const entry = JSON.parse(lines[i]);
      if (!duplicated.has(entry.emId) || entry.blocking.includes("duplicate_em_no_across_people")) continue;
      entry.blocking.push("duplicate_em_no_across_people");
      lines[i] = JSON.stringify(entry);
      blockedRows.push({ em_id: entry.emId, blocking: "duplicate_em_no_across_people", issues: entry.issues.join(" "), current_em_no: entry.plan?.terms.at(-1)?.employeeNo ?? "", evidence: "" });
      perIssue.duplicate_em_no_across_people = (perIssue.duplicate_em_no_across_people ?? 0) + 1;
    }
  }

  const rehire = groupRehireCandidates(master.map((m) => ({ emId: m.em_id, emNo: m.em_no, name: m.em_name, dob: cleanDay(m.dob), doj: cleanDay(m.doj), active: m.em_status })));
  const rehireRows = rehire.flatMap((g, i) => g.members.map((x) => ({ group: i + 1, em_id: x.emId, em_no: x.emNo, name: x.name, dob: x.dob, doj: x.doj, active: x.active, decision: "" })));

  await fs.writeFile(path.join(outDir, "employee-plans.jsonl"), `${lines.join("\n")}\n`, "utf8");
  await fs.writeFile(path.join(outDir, "blocking.csv"), toCsv(blockedRows, ["em_id", "blocking", "issues", "current_em_no", "evidence"]), "utf8");
  await fs.writeFile(path.join(outDir, "skipped.csv"), toCsv(skipped, ["em_id", "reason"]), "utf8");
  await fs.writeFile(path.join(outDir, "rehire-decisions.template.csv"), toCsv(rehireRows, ["group", "em_id", "em_no", "name", "dob", "doj", "active", "decision"]), "utf8");

  // Counts only: no names, dates of birth or numbers are printed.
  console.log(`people in the source: ${master.length}; planned: ${planned}; skipped: ${skipped.length}; blocked (need an HR decision): ${blockedRows.length}; chain decisions applied: ${decisions.size}`);
  console.log("per organization:");
  console.table(perOrg);
  console.log("issues:", perIssue);
  console.log(`possible rehires: ${rehire.length} groups (${rehireRows.length} people)`);
} finally {
  await conn.end();
}
