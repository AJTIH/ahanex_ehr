// Read-only check of the leave / attendance master import: what the plans (extract-leave-masters.mjs) say should exist against what CHAMS holds. Counts only.
// Usage: node scripts/hr-import/verify-leave-masters.mjs [--campus <code>] [--dir <folder>]
// Exit code 1 when anything is unexplained: a legacy row (leave type, shift, holiday) whose legacy_id is not on a CHAMS row, or a department / shift pair of the matrix
// that is missing, with no skipped / rejected line for it in leave-master-load-report.csv. Rows the extractor marked `fatal` are explained by leave-master-exceptions.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv } from "../../src/features/hr-master/import/csv.js";
import { buildDepartmentMap, resolveDepartments } from "../../src/features/leave-attendance-import/leave-master-plan.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const opsDir = valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(root, "database", "ops", "hr-import");
const privateDir = path.join(opsDir, "private");
const campusCode = valueOf("--campus") || "TMC";
const TABLE = { leave_types: "leave_types", shifts: "shifts", holidays: "holidays" };

const plans = (await fs.readFile(path.join(privateDir, "leave-master-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const explained = new Set(); // `${master}|${legacyId}`
try {
  for (const r of parseCsv(await fs.readFile(path.join(privateDir, "leave-master-load-report.csv"), "utf8"))) {
    if (r.result === "skipped" || r.result === "rejected") for (const id of String(r.legacy_id).split(" ").filter(Boolean)) explained.add(`${r.master}|${id}`);
  }
} catch {
  // no report yet: nothing is explained
}
const structure = await fs.readFile(path.join(opsDir, "structure-map.csv"), "utf8").catch(() => null);
const departmentMap = structure === null ? new Map() : buildDepartmentMap(parseCsv(structure));

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET SESSION TRANSACTION READ ONLY");
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);

  const summary = {};
  let unexplained = 0;
  const shiftByLegacy = new Map();
  for (const [master, table] of Object.entries(TABLE)) {
    const have = new Map((await conn.query(`SELECT legacy_id, id FROM ${table} WHERE campus_id = ? AND legacy_id IS NOT NULL`, [campus.id]))[0].map((r) => [Number(r.legacy_id), Number(r.id)]));
    if (master === "shifts") for (const [k, v] of have) shiftByLegacy.set(k, v);
    const rows = plans.filter((p) => p.master === master);
    const loadable = rows.filter((p) => !p.fatal && p.legacyId);
    let present = 0;
    let gaps = 0;
    for (const p of loadable) {
      if (have.has(p.legacyId)) present += 1;
      else if (!explained.has(`${master}|${p.legacyId}`)) gaps += 1;
    }
    unexplained += gaps;
    summary[master] = { "legacy rows": rows.length, "fatal (exceptions file)": rows.length - loadable.length, "on a CHAMS row": present, "not loaded, explained": loadable.length - present - gaps, unexplained: gaps };
  }

  // The matrix: every (department, shift) pair the plans imply must exist.
  const pairs = new Set((await conn.query("SELECT ds.department_id, ds.shift_id FROM department_shifts ds JOIN shifts s ON s.id = ds.shift_id WHERE s.campus_id = ?", [campus.id]))[0].map((r) => `${r.department_id}|${r.shift_id}`));
  let expected = 0;
  let present = 0;
  let gaps = 0;
  let unmatched = 0;
  let shiftRejected = 0;
  for (const p of plans.filter((x) => x.master === "department_shifts" && !x.fatal)) {
    const { ids } = resolveDepartments(p, departmentMap);
    if (!ids.length) {
      unmatched += 1;
      if (!explained.has(`department_shifts|${p.legacyId}`)) gaps += 1;
      continue;
    }
    for (const d of ids) {
      for (const s of p.shiftLegacyIds) {
        const shiftId = shiftByLegacy.get(s);
        expected += 1;
        if (shiftId && pairs.has(`${d}|${shiftId}`)) present += 1;
        else if (!shiftId) shiftRejected += 1; // the shift itself was refused (listed under shifts): explained there
        else if (!explained.has(`department_shifts|${p.legacyId}`)) gaps += 1;
      }
    }
  }
  unexplained += gaps;
  summary.department_shifts = { "pairs expected": expected, "pairs present": present, "rows with no CHAMS department": unmatched, "pairs of a refused shift": shiftRejected, unexplained: gaps };

  console.table(summary);
  console.log(`unexplained differences: ${unexplained}`);
  if (unexplained > 0) process.exitCode = 1;
} finally {
  await conn.end();
}
