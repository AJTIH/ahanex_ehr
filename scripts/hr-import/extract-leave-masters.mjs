// Read-only extraction of the legacy leave types, shifts, yearly holidays and department shift matrix (medi_hrm, PRODUCTION) into PLANS.
// Usage: node scripts/hr-import/extract-leave-masters.mjs
// Needs LEGACY_DB_* in .env (a read-only account). Safety: every statement passes assertSelectOnly(), the session is READ ONLY, the statements are fixed text in
// src/features/leave-attendance-import/leave-master-queries.js. The output goes only to database/ops/hr-import/private/ and the script refuses to run unless that
// folder is ignored by git. Console output is counts only (also for the shape check of the shift list column).
//   writes:  leave-master-plans.jsonl       one { master, ...plan } per legacy row (a plan with `fatal` is reported rejected by the loader)
//            leave-master-exceptions.csv    master, legacy_id, code   (what HR should look at; no values)
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { toCsv } from "../../src/features/hr-master/import/csv.js";
import { DEPARTMENT_SHIFT_SQL, HOLIDAY_SQL, LEAVE_TYPE_SQL, SHIFT_SQL } from "../../src/features/leave-attendance-import/leave-master-queries.js";
import { buildShiftRefs, describeShape, planDepartmentShift, planHoliday, planLeaveType, planShift } from "../../src/features/leave-attendance-import/leave-master-plan.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = path.join(root, "database", "ops", "hr-import", "private");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}
if (spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  console.error("Refusing to run: database/ops/hr-import/private/ is not ignored by git.");
  process.exit(1);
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

try {
  await conn.query("SET SESSION TRANSACTION READ ONLY"); // fixed text, not a request value
  await fs.mkdir(outDir, { recursive: true });

  const leaveRows = await select(LEAVE_TYPE_SQL);
  const shiftRows = await select(SHIFT_SQL);
  const holidayRows = await select(HOLIDAY_SQL);
  const matrixRows = await select(DEPARTMENT_SHIFT_SQL);

  const shape = {};
  for (const r of matrixRows) {
    const key = describeShape(r.shft_code);
    shape[key] = (shape[key] ?? 0) + 1;
  }

  const refs = buildShiftRefs(shiftRows);
  const plans = [
    ...leaveRows.map((r) => ({ master: "leave_types", ...planLeaveType(r) })),
    ...shiftRows.map((r) => ({ master: "shifts", ...planShift(r) })),
    ...holidayRows.map((r) => ({ master: "holidays", ...planHoliday(r) })),
    ...matrixRows.map((r) => ({ master: "department_shifts", ...planDepartmentShift(r, refs) })),
  ];

  const exceptions = [];
  const perIssue = {};
  const perMaster = {};
  for (const p of plans) {
    perMaster[p.master] = (perMaster[p.master] ?? 0) + 1;
    const codes = [...(p.fatal ? [p.fatal] : []), ...p.issues.map((i) => i.code)];
    for (const code of codes) {
      perIssue[`${p.master}:${code}`] = (perIssue[`${p.master}:${code}`] ?? 0) + 1;
      exceptions.push({ master: p.master, legacy_id: p.legacyId ?? "", code });
    }
  }

  await fs.writeFile(path.join(outDir, "leave-master-plans.jsonl"), `${plans.map((p) => JSON.stringify(p)).join("\n")}\n`, "utf8");
  await fs.writeFile(path.join(outDir, "leave-master-exceptions.csv"), toCsv(exceptions, ["master", "legacy_id", "code"]), "utf8");

  // Counts only: no names, codes or dates are printed.
  console.log("legacy rows per master:", perMaster);
  console.log("shift list column shape (department matrix):", shape);
  console.log(`exceptions: ${exceptions.length}`);
  console.log("issues:", perIssue);
} finally {
  await conn.end();
}
