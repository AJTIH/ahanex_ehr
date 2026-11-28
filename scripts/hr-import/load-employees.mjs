// Loads the employee import plans (extract-employees.mjs) into CHAMS: persons, employments (Emp ID), terms (Emp No), placement,
// probation and the legacy number map. Never connects to the legacy database. Default is a DRY RUN: nothing is written without --apply.
// Usage: node scripts/hr-import/load-employees.mjs [--dry-run | --apply] [--em-id N] [--limit N] [--campus <code>] [--dir <folder>] [--allow-foreign]
//   --allow-foreign  only for tests: do not refuse when CHAMS already holds employees that this import did not create
//   --dir  a folder laid out like database/ops/hr-import/ (the integration test uses a temporary one; the git-ignore check is skipped then)
// One transaction PER PERSON: a person loads completely or not at all; a failure is reported and the run goes on; a second run finishes
// the rest. Legacy numbers are kept (emp_id = em_id, employee_no = em_no); both sequences are then set to the maximum so the system
// issues the next numbers above them. Nothing existing is overwritten. Output is counts only; load-report.csv holds em_id + reason.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";
import { buildPersonLoad, overlappingEmployments, personKeysFromDecisions, reconcileLoad } from "../../src/features/employee/import/employee-load.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const WITH_VALUE = ["--em-id", "--limit", "--campus", "--dir"];
const KNOWN = new Set(["--dry-run", "--apply", "--allow-foreign", ...WITH_VALUE]);
for (let i = 0; i < args.length; i += 1) {
  if (!KNOWN.has(args[i])) fail(`Unknown or malformed argument "${args[i]}". Write options as "--limit 200" (a space, no "=").`);
  if (WITH_VALUE.includes(args[i])) {
    if (args[i + 1] === undefined || args[i + 1].startsWith("--")) fail(`${args[i]} needs a value.`);
    i += 1;
  }
}
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
for (const flag of ["--limit", "--em-id"]) if (valueOf(flag) !== null && !(Number.isInteger(Number(valueOf(flag))) && Number(valueOf(flag)) > 0)) fail(`${flag} must be a positive whole number.`);
const apply = args.includes("--apply");
if (apply && args.includes("--dry-run")) {
  console.error("Choose either --dry-run or --apply, not both.");
  process.exit(1);
}
const customDir = valueOf("--dir");
const opsDir = customDir ? path.resolve(customDir) : path.join(root, "database", "ops", "hr-import");
const privateDir = path.join(opsDir, "private");
const onlyEmId = valueOf("--em-id");
const limit = valueOf("--limit") ? Number(valueOf("--limit")) : Infinity;
const campusCode = valueOf("--campus") || "TMC";
if (!customDir && spawnSync("git", ["check-ignore", "-q", "database/ops/hr-import/private/x.csv"], { cwd: root }).status !== 0) {
  console.error("Refusing to run: database/ops/hr-import/private/ is not ignored by git, and the plans contain personal data.");
  process.exit(1);
}

const readCsv = async (file) => parseCsv(await fs.readFile(file, "utf8"));
const [orgMapRows, structureRows] = await Promise.all([readCsv(path.join(opsDir, "org-map.csv")), readCsv(path.join(opsDir, "structure-map.csv")).catch(() => null)]);
if (!structureRows) {
  console.error("structure-map.csv is missing: run load-structure.mjs --apply first.");
  process.exit(1);
}
const rehireRows = await readCsv(path.join(privateDir, "rehire-decisions.csv")).catch(() => []);
const allEntries = (await fs.readFile(path.join(privateDir, "employee-plans.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
allEntries.sort((a, b) => a.emId - b.emId);
const entries = onlyEmId ? allEntries.filter((e) => String(e.emId) === String(onlyEmId)) : allEntries;

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");

const report = [];
try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  const campusId = Number(campus.id);
  const [[hasMap]] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'legacy_employee_numbers'");
  if (!Number(hasMap.n)) throw new Error("Migration 0045 (legacy_employee_numbers) is not applied.");
  const [[foreign]] = await conn.query("SELECT COUNT(*) AS n FROM employees e WHERE e.campus_id = ? AND NOT EXISTS (SELECT 1 FROM legacy_employee_numbers l WHERE l.employee_id = e.id)", [campusId]);
  if (Number(foreign.n)) {
    const message = `${foreign.n} employee(s) in CHAMS were not created by this import (test or app data). Remove them first: their numbers would collide with legacy numbers.`;
    if (apply && !args.includes("--allow-foreign")) throw new Error(message);
    console.warn(`WARNING: ${message}`);
  }

  const [orgs] = await conn.query("SELECT id, code FROM organizations WHERE campus_id = ?", [campusId]);
  const orgIdByCode = new Map(orgs.map((o) => [o.code, Number(o.id)]));
  const orgCodeByBranch = new Map(orgMapRows.filter((r) => r.branch && r.organization_code).map((r) => [r.branch.trim(), r.organization_code.trim()]));
  const [cats] = await conn.query("SELECT id, stage FROM employment_categories WHERE campus_id = ? AND is_active = 1 ORDER BY id", [campusId]);
  const categoryIdByStage = new Map();
  for (const c of cats) if (!categoryIdByStage.has(c.stage)) categoryIdByStage.set(c.stage, Number(c.id));
  const [groups] = await conn.query("SELECT id, legacy_id FROM staff_groups WHERE campus_id = ? AND legacy_id IS NOT NULL", [campusId]);
  const staffGroupIdByLegacy = new Map(groups.map((g) => [String(g.legacy_id), Number(g.id)]));
  const structure = new Map();
  for (const r of structureRows) {
    const key = `${r.legacy_kind}|${r.organization_code}|${r.legacy_id}`;
    structure.set(key, structure.has(key) && structure.get(key) !== Number(r.chams_id) ? null : Number(r.chams_id)); // null = ambiguous: the caller falls back to the department
  }
  const [emps] = await conn.query("SELECT id, emp_id FROM employments WHERE campus_id = ?", [campusId]);
  const [terms] = await conn.query("SELECT employee_no, employment_id, status FROM employees WHERE campus_id = ? ORDER BY employment_id, term_start, id", [campusId]);
  const employmentSummary = new Map();
  for (const t of terms) {
    const s = employmentSummary.get(Number(t.employment_id)) ?? { count: 0, lastNo: null, lastStatus: null };
    employmentSummary.set(Number(t.employment_id), { count: s.count + 1, lastNo: Number(t.employee_no), lastStatus: t.status });
  }
  const existing = { employmentIdByEmpId: new Map(emps.map((e) => [Number(e.emp_id), Number(e.id)])), termOwnerByNo: new Map(terms.map((t) => [Number(t.employee_no), Number(t.employment_id)])), employmentSummary };

  // The sequences must never be below the highest legacy number, even if an earlier run died after committing people.
  async function setSequences() {
    for (const [type, sql] of [["EMP_ID", "SELECT COALESCE(MAX(emp_id), 0) AS n FROM employments WHERE campus_id = ?"], ["EMPLOYEE", "SELECT COALESCE(MAX(employee_no), 0) AS n FROM employees WHERE campus_id = ?"]]) {
      const [[max]] = await conn.query(sql, [campusId]);
      await conn.execute(
        "INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number) VALUES (?, ?, 0, ?) ON DUPLICATE KEY UPDATE last_number = GREATEST(last_number, VALUES(last_number))",
        [campusId, type, Number(max.n)],
      );
    }
  }

  // rehire groups: one person only on HR's explicit "same person"; employments of one person must not overlap
  const personKeyByEmId = personKeysFromDecisions(rehireRows);
  const refused = new Set();
  const byKey = new Map();
  const personIdByKey = new Map();
  if (personKeyByEmId.size) {
    // A "same person" group whose first member was loaded in an earlier run: the next member must join that person, not create another.
    const empIdToKey = new Map();
    for (const e of allEntries) if (e.plan && personKeyByEmId.has(String(e.emId))) empIdToKey.set(Number(e.plan.employment.empId), personKeyByEmId.get(String(e.emId)));
    if (empIdToKey.size) {
      const [loadedMembers] = await conn.query("SELECT emp_id, person_id FROM employments WHERE campus_id = ? AND emp_id IN (?)", [campusId, [...empIdToKey.keys()]]);
      for (const r of loadedMembers) personIdByKey.set(empIdToKey.get(Number(r.emp_id)), Number(r.person_id));
    }
  }
  for (const e of allEntries) {
    const key = personKeyByEmId.get(String(e.emId));
    if (key) (byKey.get(key) ?? byKey.set(key, []).get(key)).push(e);
  }
  for (const members of byKey.values()) {
    const overlap = overlappingEmployments(members);
    if (overlap) for (const id of overlap) refused.add(String(id));
  }

  // HR's per-person designation for people who have none in InteliQo: private/placement-overrides.csv (em_id, designation_id = CHAMS id)
  const placementOverrides = new Map();
  try {
    for (const r of parseCsv(await fs.readFile(path.join(privateDir, "placement-overrides.csv"), "utf8"))) {
      if (r.em_id && Number.isInteger(Number(r.designation_id)) && Number(r.designation_id) > 0) placementOverrides.set(String(r.em_id).trim(), Number(r.designation_id));
    }
  } catch {
    // no overrides
  }
  const ctx = { orgCodeByBranch, orgIdByCode, structure, categoryIdByStage, staffGroupIdByLegacy, existing, personKeyByEmId, placementOverrides };
  const counts = { loaded: 0, skipped: 0, conflicts: 0, blocked: 0, failed: 0 };
  let considered = 0;
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}`);
  if (apply) await setSequences();

  for (const entry of entries) {
    if (considered >= limit) break;
    considered += 1;
    const id = entry.emId;
    if (refused.has(String(id))) {
      counts.conflicts += 1;
      report.push({ em_id: id, result: "conflict", reason: "rehire_group_overlaps" });
      continue;
    }
    const load = buildPersonLoad(entry, ctx);
    if (load.skip === "blocked") { counts.blocked += 1; report.push({ em_id: id, result: "blocked", reason: entry.blocking.join(" ") }); continue; }
    if (load.skip) { counts.skipped += 1; report.push({ em_id: id, result: "skipped", reason: load.skip }); continue; }
    if (load.conflicts.length) { counts.conflicts += 1; report.push({ em_id: id, result: "conflict", reason: load.conflicts.join(" ") }); continue; }
    if (!apply) {
      counts.loaded += 1;
      report.push({ em_id: id, result: "would load", reason: "" });
      existing.employmentIdByEmpId.set(entry.plan.employment.empId, -1);
      for (const t of entry.plan.terms) existing.termOwnerByNo.set(t.employeeNo, -1);
      continue;
    }

    const newKeys = new Map();
    await conn.beginTransaction();
    try {
      let personId = null;
      let employmentId = null;
      const termIds = [];
      for (const s of load.steps) {
        if (s.type === "ensurePerson") {
          personId = personIdByKey.get(s.key) ?? null;
          if (!personId) {
            const [r] = await conn.execute("INSERT INTO persons (campus_id, full_name, mobile_no, email) VALUES (?, ?, ?, ?)", [campusId, s.fullName, s.mobileNo, s.email]);
            personId = r.insertId;
            newKeys.set(s.key, personId);
          }
        } else if (s.type === "insertEmployment") {
          const [r] = await conn.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on, ended_on, end_reason) VALUES (?, ?, ?, ?, ?, ?)", [campusId, personId, s.empId, s.startedOn, s.endedOn, s.endReason]);
          employmentId = r.insertId;
        } else if (s.type === "insertTerm") {
          const [r] = await conn.execute(
            `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, staff_group_id, employee_no, joined_on, term_start, term_end,
                                    previous_employee_id, status, closed_reason, left_on)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [campusId, personId, employmentId, s.categoryId, s.organizationId, s.staffGroupId, s.employeeNo, s.joinedOn, s.termStart, s.termEnd, s.previousIndex === null ? null : termIds[s.previousIndex], s.status, s.closedReason, s.leftOn],
          );
          termIds[s.index] = r.insertId;
        } else if (s.type === "insertAssignment") {
          await conn.execute("INSERT INTO employment_assignments (employee_id, organization_id, department_id, designation_id, effective_from, effective_to) VALUES (?, ?, ?, ?, ?, ?)", [termIds[s.termIndex], s.organizationId, s.departmentId, s.designationId, s.effectiveFrom, s.effectiveTo]);
        } else if (s.type === "insertProbation") {
          await conn.execute("INSERT INTO employee_probations (employee_id, started_on, base_days, confirmed_on) VALUES (?, ?, 180, ?)", [termIds[s.termIndex], s.startedOn, s.confirmedOn]);
        } else if (s.type === "insertNumberMap") {
          await conn.execute("INSERT INTO legacy_employee_numbers (campus_id, legacy_em_id, legacy_em_no, employee_id, first_seen, last_seen, evidence) VALUES (?, ?, ?, ?, ?, ?, ?)", [campusId, id, s.legacyEmNo, termIds[s.termIndex] ?? null, s.firstSeen, s.lastSeen, s.evidence || "plan"]);
        }
      }
      await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', 'employees', ?, ?, ?)", [
        campusId,
        termIds.at(-1) ?? null,
        `Imported from the legacy system (Emp ID ${entry.plan.employment.empId})`,
        JSON.stringify({ terms: entry.plan.terms.length }),
      ]);
      await conn.commit();
      for (const [k, v] of newKeys) personIdByKey.set(k, v); // remembered only after the commit
      existing.employmentIdByEmpId.set(entry.plan.employment.empId, employmentId);
      for (const t of entry.plan.terms) existing.termOwnerByNo.set(t.employeeNo, employmentId);
      counts.loaded += 1;
      report.push({ em_id: id, result: "loaded", reason: "" });
    } catch (error) {
      await conn.rollback();
      counts.failed += 1;
      report.push({ em_id: id, result: "failed", reason: error?.code ?? "error" }); // never the message: it can quote a value
    }
  }

  if (apply) {
    await setSequences();
  }
  if (apply && counts.loaded > 0) {
    await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', 'employees', NULL, ?, ?)", [
      campusId,
      `Employees imported from the legacy system (${counts.loaded} people)`,
      JSON.stringify(counts),
    ]);
  }

  await fs.mkdir(privateDir, { recursive: true });
  await fs.writeFile(path.join(privateDir, "load-report.csv"), toCsv(report, ["em_id", "result", "reason"]), "utf8");
  const r = reconcileLoad(considered, counts);
  console.log(`in ${r.total} = ${r.loaded} ${apply ? "loaded" : "to load"} + ${r.skipped} skipped + ${r.conflicts} conflicts + ${r.blocked} blocked + ${r.failed} failed${r.balanced ? "" : "  !! DOES NOT BALANCE"}`);
} finally {
  await conn.end();
}
