// Loads the owner-approved structure review files (structure-*.review.csv) into the CHAMS departments, sections (child
// departments) and designations of each organization. Never connects to the legacy database. Default is a DRY RUN.
// Usage: node scripts/hr-import/load-structure.mjs [--dry-run | --apply] [--campus <code>] [--dir <folder>]
// Matching is by organization + normalized name, so rows that already exist (the seed's sample departments) are reused and a
// second --apply inserts nothing. Writes database/ops/hr-import/structure-map.csv (legacy id -> CHAMS id) that the employee
// loader reads. Codes are issued from document_sequences exactly as the app does (DEP0001, DSG0001 ...).
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { buildStructureLoad, parseOrgMap } from "../../src/features/hr-master/import/structure-map.js";

const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const apply = args.includes("--apply");
const dir = valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "database", "ops", "hr-import");
const campusCode = valueOf("--campus") || "TMC";
if (apply && args.includes("--dry-run")) {
  console.error("Choose either --dry-run or --apply, not both.");
  process.exit(1);
}

const read = async (file) => parseCsv(await fs.readFile(path.join(dir, file), "utf8"));
const kept = (rows) => rows.filter((r) => String(r.action).trim() === "keep" && String(r.proposed).trim());
const [orgMapRows, deptRows, sectRows, desgRows] = await Promise.all([read("org-map.csv"), read("structure-departments.review.csv"), read("structure-sections.review.csv"), read("structure-designations.review.csv")]);
const planned = {
  departments: kept(deptRows).map((r) => ({ orgCode: r.org, key: r.key, name: r.proposed.trim(), legacyIds: r.legacy_ids.split(" ").filter(Boolean) })),
  sections: kept(sectRows).map((r) => ({ orgCode: r.org, deptKey: r.parent_key, key: r.key, name: r.proposed.trim(), legacyIds: r.legacy_ids.split(" ").filter(Boolean) })),
  designations: kept(desgRows).map((r) => ({ orgCode: r.org, key: r.key, name: r.proposed.trim(), legacyIds: r.legacy_ids.split(" ").filter(Boolean) })),
};

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");

try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  const [orgs] = await conn.query("SELECT id, code FROM organizations WHERE campus_id = ?", [campus.id]);
  const orgIdByCode = new Map(orgs.map((o) => [o.code, Number(o.id)]));
  const { problems } = parseOrgMap(orgMapRows, [...orgIdByCode.keys()]);
  if (problems.length) throw new Error(`org-map.csv: ${problems.join(" ")}`);

  const [departments] = await conn.query("SELECT d.id, d.organization_id, d.parent_department_id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ?", [campus.id]);
  const [designations] = await conn.query("SELECT g.id, g.organization_id, g.name FROM designations g JOIN organizations o ON o.id = g.organization_id WHERE o.campus_id = ?", [campus.id]);
  const load = buildStructureLoad(planned, { departments, designations }, orgIdByCode);
  if (load.problems.length) throw new Error(load.problems.join("\n"));
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}`);
  console.log(`departments: ${planned.departments.length} planned, ${load.departmentInserts.length} to insert; sections: ${planned.sections.length} planned, ${load.sectionInserts.length} to insert, ${load.mergedSections.length} merged into their department; designations: ${planned.designations.length} planned, ${load.designationInserts.length} to insert`);
  if (!apply) process.exit(0);

  async function nextCode(documentType, prefix) {
    await conn.execute("INSERT IGNORE INTO document_sequences (campus_id, document_type, sequence_year, last_number) VALUES (?, ?, 0, 0)", [campus.id, documentType]);
    await conn.execute("UPDATE document_sequences SET last_number = LAST_INSERT_ID(last_number + 1) WHERE campus_id = ? AND document_type = ? AND sequence_year = 0", [campus.id, documentType]);
    const [[issued]] = await conn.query("SELECT LAST_INSERT_ID() AS n");
    return `${prefix}${String(issued.n).padStart(4, "0")}`;
  }

  const idByKey = new Map(load.matched);
  await conn.beginTransaction();
  try {
    for (const d of load.departmentInserts) {
      const [r] = await conn.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [orgIdByCode.get(d.orgCode), await nextCode("DEPARTMENT", "DEP"), d.name]);
      idByKey.set(d.key, r.insertId);
    }
    for (const s of load.sectionInserts) {
      const [r] = await conn.execute("INSERT INTO departments (organization_id, parent_department_id, code, name) VALUES (?, ?, ?, ?)", [orgIdByCode.get(s.orgCode), idByKey.get(s.deptKey), await nextCode("DEPARTMENT", "DEP"), s.name]);
      idByKey.set(s.key, r.insertId);
    }
    for (const m of load.mergedSections) idByKey.set(m.key, idByKey.get(m.deptKey)); // same-name section = the department itself
    for (const g of load.designationInserts) {
      const [r] = await conn.execute("INSERT INTO designations (organization_id, code, name) VALUES (?, ?, ?)", [orgIdByCode.get(g.orgCode), await nextCode("DESIGNATION", "DSG"), g.name]);
      idByKey.set(g.key, r.insertId);
    }
    await conn.execute(
      "INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', 'departments', NULL, ?, ?)",
      [campus.id, "Organization structure imported from the legacy system", JSON.stringify({ departments: load.departmentInserts.length, sections: load.sectionInserts.length, designations: load.designationInserts.length })],
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  }

  const mapRows = [];
  for (const [kind, list] of [["department", planned.departments], ["section", planned.sections], ["designation", planned.designations]]) {
    for (const e of list) for (const legacyId of e.legacyIds) mapRows.push({ legacy_kind: kind, legacy_id: legacyId, organization_code: e.orgCode, chams_id: idByKey.get(e.key) });
  }
  await fs.writeFile(path.join(dir, "structure-map.csv"), toCsv(mapRows, ["legacy_kind", "legacy_id", "organization_code", "chams_id"]), "utf8");
  console.log(`structure-map.csv: ${mapRows.length} rows`);
} finally {
  await conn.end();
}
