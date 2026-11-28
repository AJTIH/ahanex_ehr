// Read-only analysis of the legacy InteliQo database (medi_hrm, PRODUCTION): rebuilds each person's chain of Emp Nos and lists
// possible rehires, so HR can confirm them before any employee is imported. It never writes to any database.
// Usage: node scripts/hr-import/chain-report.mjs
// Needs LEGACY_DB_* in .env (a read-only account). Safety: every statement passes assertSelectOnly(), the session is READ ONLY,
// identifiers come only from the lists below. The output holds PERSONAL DATA (names, dates of birth), so it is written only to
// database/ops/hr-import/private/, and the script refuses to run unless that folder is ignored by git.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { buildChain, groupRehireCandidates } from "../../src/features/employee/import/chain.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = path.join(root, "database", "ops", "hr-import", "private");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}
const ignored = spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root });
if (ignored.status !== 0) {
  console.error("Refusing to run: database/ops/hr-import/private/ is not ignored by git, and the report contains personal data.");
  process.exit(1);
}

// Daily data that carries both the person (emp_id) and the number in force (em_no): table, date column. Verified 2026-11-21.
const ACTIVITY = [
  { source: "punch_master", table: "punch_master", date: "duty_day" },
  { source: "hrm_duty_plan", table: "hrm_duty_plan", date: "duty_day" },
  { source: "doctor_dutyplan", table: "doctor_dutyplan", date: "duty_day" },
  { source: "hrm_emp_wage_log", table: "hrm_emp_wage_log", date: "changed_date" },
  { source: "hrm_halfdayrequest", table: "hrm_halfdayrequest", date: "leavedate" },
];
const D = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const ident = (value) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error(`Unsafe identifier: ${value}`);
  return `\`${value}\``;
};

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
const push = (map, key, value) => {
  const list = map.get(String(key)) ?? [];
  list.push(value);
  map.set(String(key), list);
};

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });

  const master = await select(`SELECT em_id, em_no, em_name, ${D("em_dob")} AS dob, ${D("em_doj")} AS doj, em_status FROM hrm_emp_master`);
  const contracts = new Map();
  for (const r of await select(`SELECT em_id, em_no, ${D("em_cont_start")} AS s, ${D("em_cont_end")} AS e FROM hrm_emp_contract_detl`)) push(contracts, r.em_id, { empNo: r.em_no, start: r.s, end: r.e });
  const logs = new Map();
  for (const r of await select(`SELECT em_id, em_no, ${D("em_doj")} AS doj FROM hrm_emplog_contract`)) push(logs, r.em_id, { empNo: r.em_no, doj: r.doj });
  const activity = new Map();
  for (const { source, table, date } of ACTIVITY) {
    const rows = await select(`SELECT emp_id, em_no, ${D(`MIN(${ident(date)})`)} AS f, ${D(`MAX(${ident(date)})`)} AS l FROM ${ident(table)} WHERE emp_id IS NOT NULL AND em_no IS NOT NULL GROUP BY emp_id, em_no`);
    for (const r of rows) push(activity, r.emp_id, { source, empNo: r.em_no, firstDate: r.f, lastDate: r.l });
    console.log(`${source}: ${rows.length} person-number pairs`);
  }

  const chains = [];
  const exceptions = [];
  const perIssue = {};
  let withManyNumbers = 0;
  for (const m of master) {
    const result = buildChain({ current: { empNo: m.em_no, doj: m.doj }, contracts: contracts.get(String(m.em_id)) ?? [], logs: logs.get(String(m.em_id)) ?? [], activity: activity.get(String(m.em_id)) ?? [] });
    if (result.terms.length > 1) withManyNumbers += 1;
    result.terms.forEach((t, index) => chains.push({ em_id: m.em_id, seq: index + 1, em_no: t.empNo, first_date: t.firstDate ?? "", last_date: t.lastDate ?? "", sources: t.sources.join(" ") }));
    for (const issue of result.issues) {
      exceptions.push({ em_id: m.em_id, issue });
      perIssue[issue] = (perIssue[issue] ?? 0) + 1;
    }
  }

  const groups = groupRehireCandidates(master.map((m) => ({ emId: m.em_id, emNo: m.em_no, name: m.em_name, dob: m.dob, doj: m.doj, active: m.em_status })));
  const rehire = groups.flatMap((g, index) => g.members.map((m) => ({ group: index + 1, em_id: m.emId, em_no: m.emNo, name: m.name, dob: m.dob, doj: m.doj, active: m.active })));

  await fs.writeFile(path.join(outDir, "chains.csv"), toCsv(chains, ["em_id", "seq", "em_no", "first_date", "last_date", "sources"]), "utf8");
  await fs.writeFile(path.join(outDir, "exceptions.csv"), toCsv(exceptions, ["em_id", "issue"]), "utf8");
  await fs.writeFile(path.join(outDir, "rehire-candidates.csv"), toCsv(rehire, ["group", "em_id", "em_no", "name", "dob", "doj", "active"]), "utf8");

  // Counts only: no names, dates of birth or numbers are printed.
  console.log(`people: ${master.length}; with 2 or more numbers: ${withManyNumbers}; people with at least one issue: ${new Set(exceptions.map((e) => e.em_id)).size}`);
  console.log("issues:", perIssue);
  console.log(`possible rehires: ${groups.length} groups (${rehire.length} people)`);
} finally {
  await conn.end();
}
