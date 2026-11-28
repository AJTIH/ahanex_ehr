// Loads the owner-approved review CSVs (database/ops/hr-import/<key>.review.csv) into the CHAMS lookup tables.
// It never connects to the legacy database. Default is a dry run: nothing is written until --apply is given.
// Usage: node scripts/hr-import/load.mjs [--all | --master <key>] [--dry-run | --apply] [--campus <code>] [--dir <folder>]
//   --dry-run (default)  plan only; writes the load reports, changes no table
//   --apply              inserts / updates in one transaction per master, one audit event per master
// Repeatable: rows are matched on legacy_id, so a second --apply inserts and updates nothing.
// Reports: database/ops/hr-import/<key>.load-report.csv (one line per input row and what happened to it).
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { HR_MASTERS } from "../../src/features/hr-master/constants/hr-masters.js";
import { LOAD_ORDER } from "../../src/features/hr-master/import/legacy-map.js";
import { buildIdMap, buildLoadPlan, reconcile } from "../../src/features/hr-master/import/load-plan.js";
import { parseCsv, toCsv } from "../../src/features/hr-master/import/csv.js";

const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
// --dir points at another folder of review CSVs (the integration test uses a temporary one).
const dir = valueOf("--dir") ? path.resolve(valueOf("--dir")) : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "database", "ops", "hr-import");
const apply = args.includes("--apply");
const wanted = valueOf("--master");
const campusCode = valueOf("--campus") || "TMC";
if (apply && args.includes("--dry-run")) {
  console.error("Choose either --dry-run or --apply, not both.");
  process.exit(1);
}
if (wanted && !Object.hasOwn(HR_MASTERS, wanted)) {
  console.error(`Unknown master "${wanted}". Known: ${LOAD_ORDER.join(", ")}`);
  process.exit(1);
}

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
const conn = await mysql.createConnection({ host: DB_HOST, port: Number(DB_PORT || 3306), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: "utf8mb4" });
await conn.query("SET time_zone = '+00:00'");

const REPORT_COLUMNS = ["legacy_id", "result", "reason", "name"];

try {
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = ?", [campusCode]);
  if (!campus) throw new Error(`No campus with code ${campusCode}.`);
  const campusId = Number(campus.id);
  console.log(`${apply ? "APPLY" : "DRY RUN"} on database ${DB_NAME}, campus ${campusCode}`);

  const idMaps = {}; // master key -> Map(legacy id -> CHAMS id) used by its children
  for (const key of LOAD_ORDER) {
    const master = HR_MASTERS[key];
    const selected = !wanted || wanted === key;
    const csvPath = path.join(dir, `${key}.review.csv`);
    let rows;
    try {
      rows = parseCsv(await fs.readFile(csvPath, "utf8"));
    } catch {
      if (selected) console.log(`${key}: no review file, skipped`);
      idMaps[key] = new Map();
      continue;
    }

    const columns = ["id", "legacy_id", "name", "updated_by"];
    if (master.parent) columns.push(`${master.parent.column} AS parent_id`);
    if (master.extra) columns.push(`${master.extra.column} AS extra`);
    const [existingRows] = await conn.query(`SELECT ${columns.join(", ")} FROM ${master.table} WHERE campus_id = ?`, [campusId]);
    const existing = existingRows.map((row) => ({
      id: Number(row.id),
      legacyId: row.legacy_id === null ? null : Number(row.legacy_id),
      name: row.name,
      parentId: row.parent_id === undefined || row.parent_id === null ? null : Number(row.parent_id),
      extra: row.extra ?? null,
      editedInApp: row.updated_by !== null, // changed in the app after the import (or after it was added there)
    }));

    const plan = buildLoadPlan(rows, existing, master.parent ? idMaps[master.parent.key] ?? new Map() : new Map(), {
      hasParent: Boolean(master.parent),
      extraPattern: master.extra?.pattern ?? null,
    });

    // A dry run gives rows it would insert a placeholder id so their children are planned too. A real run never uses placeholders:
    // a parent that is not applied in this run simply leaves its children rejected as parent_not_loaded.
    const rowById = new Map(rows.map((row) => [String(row.legacy_id), row]));
    const insertedIdByLegacy = new Map(apply ? [] : plan.inserts.map((insert) => [insert.legacyId, `new:${insert.legacyId}`]));
    if (selected && apply) {
      await conn.beginTransaction();
      try {
        const failed = new Set();
        // The collation can call two names equal that the plan did not (accents): that one row is rejected, the run goes on.
        // A duplicate-key error rolls back only its own statement in InnoDB, so the transaction stays usable.
        const tryRow = async (legacyId, row, run) => {
          try {
            return await run();
          } catch (error) {
            if (error?.code !== "ER_DUP_ENTRY") throw error;
            failed.add(String(legacyId));
            plan.rejects.push({ legacyId: String(legacyId), reason: "name_exists_in_chams", row });
            return null;
          }
        };
        for (const insert of plan.inserts) {
          const names = ["campus_id", "name", "legacy_id"];
          const values = [campusId, insert.name, Number(insert.legacyId)];
          if (master.parent) { names.push(master.parent.column); values.push(insert.parentId); }
          if (master.extra) { names.push(master.extra.column); values.push(insert.extra); }
          const result = await tryRow(insert.legacyId, rowById.get(String(insert.legacyId)), async () => (await conn.execute(`INSERT INTO ${master.table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, values))[0]);
          if (result) insertedIdByLegacy.set(insert.legacyId, result.insertId);
        }
        for (const update of plan.updates) {
          const sets = ["name = ?"];
          const values = [update.name];
          if (master.parent) { sets.push(`${master.parent.column} = ?`); values.push(update.parentId); }
          if (master.extra) { sets.push(`${master.extra.column} = ?`); values.push(update.extra); }
          await tryRow(update.legacyId, rowById.get(String(update.legacyId)), () => conn.execute(`UPDATE ${master.table} SET ${sets.join(", ")} WHERE id = ?`, [...values, update.id]));
        }
        plan.inserts = plan.inserts.filter((x) => !failed.has(String(x.legacyId)));
        plan.updates = plan.updates.filter((x) => !failed.has(String(x.legacyId)));
        const counts = reconcile(rows, plan);
        if (!counts.balanced) throw new Error(`${key}: the counts do not balance; nothing was written for this list.`);
        await conn.execute(
          "INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, NULL, ?, ?)",
          [campusId, master.table, `${master.title}: import from the legacy system (${counts.inserted} added, ${counts.updated} updated)`.slice(0, 255), JSON.stringify(counts)],
        );
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    }
    idMaps[key] = buildIdMap(plan, existing, insertedIdByLegacy);
    if (!selected) continue;

    const nameOf = new Map(rows.map((row) => [String(row.legacy_id), row.proposed]));
    const report = [
      ...plan.inserts.map((x) => ({ legacy_id: x.legacyId, result: apply ? "inserted" : "would insert", reason: "", name: x.name })),
      ...plan.updates.map((x) => ({ legacy_id: x.legacyId, result: apply ? "updated" : "would update", reason: "", name: x.name })),
      ...plan.skips.map((x) => ({ legacy_id: x.legacyId, result: "skipped", reason: x.reason, name: nameOf.get(String(x.legacyId)) ?? "" })),
      ...plan.rejects.map((x) => ({ legacy_id: x.legacyId, result: "rejected", reason: x.reason, name: nameOf.get(String(x.legacyId)) ?? "" })),
      ...plan.warnings.map((x) => ({ legacy_id: x.legacyId, result: "warning", reason: x.reason, name: nameOf.get(String(x.legacyId)) ?? "" })),
    ];
    await fs.writeFile(path.join(dir, `${key}.load-report.csv`), toCsv(report, REPORT_COLUMNS), "utf8");
    const c = reconcile(rows, plan);
    console.log(`${key}: in ${c.in} = ${c.inserted} ${apply ? "inserted" : "to insert"} + ${c.updated} ${apply ? "updated" : "to update"} + ${c.skipped} skipped + ${c.rejected} rejected${c.balanced ? "" : "  !! DOES NOT BALANCE"}${plan.warnings.length ? ` (${plan.warnings.length} warnings)` : ""}`);
  }
} finally {
  await conn.end();
}
