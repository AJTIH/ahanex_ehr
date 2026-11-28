// Read-only extraction of the organization structure the legacy employees use (departments, sections, designations per branch)
// from medi_hrm (PRODUCTION). Writes review CSVs into database/ops/hr-import/ for the owner to approve before anything is loaded.
// Usage: node scripts/hr-import/extract-structure.mjs [--force]
// Needs LEGACY_DB_* in .env (a read-only account) and database/ops/hr-import/org-map.csv (branch -> organization code).
// Safety: every statement passes assertSelectOnly(), the session is READ ONLY; it REFUSES to overwrite review files unless --force.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { assertSelectOnly } from "../../src/features/hr-master/import/sql-guard.js";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { planStructure, unmappedBranches } from "../../src/features/hr-master/import/structure-map.js";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "database", "ops", "hr-import");
const force = process.argv.includes("--force");
const { LEGACY_DB_HOST, LEGACY_DB_PORT, LEGACY_DB_USER, LEGACY_DB_PASSWORD, LEGACY_DB_NAME } = process.env;
if (!LEGACY_DB_HOST || !LEGACY_DB_USER || !LEGACY_DB_PASSWORD) {
  console.error("Set LEGACY_DB_HOST, LEGACY_DB_USER and LEGACY_DB_PASSWORD (and LEGACY_DB_NAME) in .env first.");
  process.exit(1);
}

const FILES = { departments: "structure-departments.review.csv", sections: "structure-sections.review.csv", designations: "structure-designations.review.csv" };
if (!force) {
  const present = [];
  for (const file of Object.values(FILES)) {
    try {
      await fs.access(path.join(outDir, file));
      present.push(file);
    } catch {
      // not there yet: fine
    }
  }
  if (present.length) {
    console.error(`These review files already exist and may hold your edits: ${present.join(", ")}.\nRe-run with --force to overwrite them (or move them away first).`);
    process.exit(1);
  }
}

let orgMapRows;
try {
  orgMapRows = parseCsv(await fs.readFile(path.join(outDir, "org-map.csv"), "utf8"));
} catch {
  console.error("database/ops/hr-import/org-map.csv is missing (columns: branch, organization_code).");
  process.exit(1);
}
const orgByBranch = new Map(orgMapRows.filter((r) => r.branch && r.organization_code).map((r) => [r.branch.trim(), r.organization_code.trim()]));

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
  const rows = (
    await select(
      `SELECT b.branch_name AS branch, m.em_department AS dept_id, d.dept_name, m.em_dept_section AS sect_id, s.sect_name,
              m.em_designation AS desg_id, g.desg_name, COUNT(*) AS n
         FROM hrm_emp_master m
         LEFT JOIN hrm_branch b ON b.branch_slno = m.em_branch
         LEFT JOIN hrm_department d ON d.dept_id = m.em_department
         LEFT JOIN hrm_dept_section s ON s.sect_id = m.em_dept_section
         LEFT JOIN designation g ON g.desg_slno = m.em_designation
        GROUP BY b.branch_name, m.em_department, d.dept_name, m.em_dept_section, s.sect_name, m.em_designation, g.desg_name`,
    )
  ).map((r) => ({ branch: r.branch, deptId: r.dept_id, deptName: r.dept_name, sectId: r.sect_id, sectName: r.sect_name, desgId: r.desg_id, desgName: r.desg_name, count: Number(r.n) }));

  const missing = unmappedBranches(rows.map((r) => r.branch), orgByBranch);
  if (missing.length) console.warn(`Branches without an organization in org-map.csv: ${missing.join(", ")} (their people are not planned).`);
  const plan = planStructure(rows, orgByBranch);

  const asRow = (e, parentKey) => ({ org: e.orgCode, parent_key: parentKey ?? "", key: e.key, original: e.originals.join(" | "), proposed: e.name, legacy_ids: e.legacyIds.join(" "), used_by: e.usedBy, action: "keep", note: "" });
  const columns = ["org", "parent_key", "key", "original", "proposed", "legacy_ids", "used_by", "action", "note"];
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, FILES.departments), toCsv(plan.departments.map((e) => asRow(e)), columns), "utf8");
  await fs.writeFile(path.join(outDir, FILES.sections), toCsv(plan.sections.map((e) => asRow(e, e.deptKey)), columns), "utf8");
  await fs.writeFile(path.join(outDir, FILES.designations), toCsv(plan.designations.map((e) => asRow(e)), columns), "utf8");

  const perOrg = {};
  for (const kind of ["departments", "sections", "designations"]) for (const e of plan[kind]) (perOrg[e.orgCode] ??= { departments: 0, sections: 0, designations: 0 })[kind] += 1;
  console.table(perOrg);
  console.log(`people in an unmapped branch (not planned): ${plan.unmapped}`);
} finally {
  await conn.end();
}
