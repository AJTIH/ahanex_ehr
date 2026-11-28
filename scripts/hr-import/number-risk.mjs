// Which Emp Nos are at stake for the people HR still has to decide? READ-ONLY on the legacy database; writes nothing to CHAMS.
// Usage: node scripts/hr-import/number-risk.mjs
// Reads private/employee-plans.jsonl (blocked people), asks medi_hrm for each person's current em_no, and classifies every number:
//   current                 the person's live number in InteliQo: always kept, whatever HR decides
//   claimed_by_other        the number is ANOTHER person's live number: this person's claim is probably a data error
//   history_only            an older number of this person: kept only if HR's chain keeps it
// A number seen in punch_master is flagged `has_punches` (the punching machine / RFID card used it).
// Console: counts only. Detail: private/number-risk.csv (em_id, reasons, number, class, has_punches, owner_em_id).
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = path.join(root, "database", "ops", "hr-import", "private");
if (spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  console.error("Refusing to run: the private folder is not ignored by git.");
  process.exit(1);
}
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: LEGACY_DB_HOST, port: Number(LEGACY_DB_PORT || 3306), user: LEGACY_DB_USER, password: LEGACY_DB_PASSWORD, database: LEGACY_DB_NAME || "medi_hrm", charset: "utf8mb4" });
try {
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const sql = "SELECT em_id, em_no FROM hrm_emp_master";
  assertSelectOnly(sql);
  const [master] = await conn.query(sql);
  const ownersByNo = new Map();
  for (const m of master) {
    const k = Number(m.em_no);
    ownersByNo.set(k, [...(ownersByNo.get(k) ?? []), Number(m.em_id)]);
  }
  const currentOf = new Map(master.map((m) => [Number(m.em_id), Number(m.em_no)]));

  const entries = (await fs.readFile(path.join(dir, "employee-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.blocking?.length);
  const rows = [];
  for (const e of entries) {
    const current = currentOf.get(Number(e.emId));
    const nums = new Map([[current, "master"]]);
    for (const n of e.plan?.numbers ?? []) nums.set(Number(n.legacyEmNo), String(n.evidence ?? ""));
    for (const [no, evidence] of nums) {
      const owners = (ownersByNo.get(no) ?? []).filter((id) => id !== Number(e.emId));
      const cls = no === current ? "current" : owners.length ? "claimed_by_other" : "history_only";
      rows.push({ em_id: e.emId, reasons: e.blocking.join(" "), number: no, class: cls, has_punches: /punch_master/.test(evidence) ? "yes" : "no", owner_em_id: owners.join(" ") });
    }
  }
  await fs.writeFile(path.join(dir, "number-risk.csv"), toCsv(rows, ["em_id", "reasons", "number", "class", "has_punches", "owner_em_id"]), "utf8");

  const people = new Set(rows.map((r) => r.em_id));
  const by = (f) => rows.filter(f).length;
  console.log(`blocked people: ${people.size}; numbers involved: ${rows.length}`);
  console.log(`  current numbers (always kept):            ${by((r) => r.class === "current")}`);
  console.log(`  history_only (kept only if HR's chain keeps them): ${by((r) => r.class === "history_only")} (${by((r) => r.class === "history_only" && r.has_punches === "yes")} with punches)`);
  console.log(`  claimed_by_other (another person's live number):   ${by((r) => r.class === "claimed_by_other")} (${by((r) => r.class === "claimed_by_other" && r.has_punches === "yes")} with punches)`);
  const perReason = {};
  for (const r of rows.filter((x) => x.class !== "current")) for (const code of r.reasons.split(" ")) perReason[code] = (perReason[code] ?? 0) + 1;
  console.log("non-current numbers by blocking reason:", perReason);
} finally {
  await conn.end();
}
