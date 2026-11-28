// Registry of BIS datasets: what is fetched from the (read-only) Oracle EHR and where it lands in the MySQL
// analytics database. Plain module (no "@/" alias) — shared by the web app and worker/.
//
// ADD A DATASET: create <name>.js here (copy the shape below), import it, add it to DATASETS, and add an
// analytics migration (database/analytics-migrations/) that creates its target table with a UNIQUE key on
// `keyColumns`. Datasets are developer-reviewed code, never user input. Oracle is READ ONLY — see
// doc/architecture/bis-architecture.md.
//
//   export const pharmacySales = {
//     code: "pharmacy-sales",              // stable id, lower-case-with-dashes
//     label: "Pharmacy sales lines",
//     description: "Bill lines from the pharmacy billing view.",
//     enabled: true,                       // false = skipped by the nightly job, hidden from manual fetch
//     mode: "incremental",                 // "incremental": rows whose watermark column is in the window,
//                                          //   upserted by keyColumns (re-runs never duplicate)
//                                          // "snapshot": the whole source replaces the target each run
//     source: {
//       table: "OWNER.VIEW_OR_TABLE",      // an approved read-only view is preferred
//       watermarkColumn: "BILL_DATE",      // created/changed timestamp; required for "incremental"
//       orderBy: ["BILL_ID", "LINE_NO"],
//       // or, instead of table/watermarkColumn: sql: "SELECT … WHERE … >= TO_DATE(:from_ts, 'YYYY-MM-DD HH24:MI:SS') …"
//     },
//     target: { table: "fact_pharmacy_sales", keyColumns: ["bill_id", "line_no"] },
//     columns: [
//       { source: "BILL_ID",   target: "bill_id",   type: "string" },     // string | integer | decimal | date | datetime
//       { source: "LINE_NO",   target: "line_no",   type: "integer" },
//       { source: "NET_VALUE", target: "net_value", type: "decimal" },    // money: decimal, never float
//       { source: "BILL_DATE", target: "bill_date", type: "datetime" },
//     ],
//   };

import { connectivityCheck } from "./connectivity-check.js";
import { COLUMN_TYPES, isIdentifier, isQualifiedIdentifier } from "./query-builder.js";

export const DATASETS = [connectivityCheck];

// Throws with a clear message if a definition is malformed — called once at load so a typo is caught at
// startup, not in the middle of a nightly run.
function validateDataset(ds) {
  const fail = (message) => {
    throw new Error(`BIS dataset "${ds?.code ?? "?"}": ${message}`);
  };
  if (!/^[a-z0-9][a-z0-9-]*$/.test(ds.code ?? "")) fail("code must be lower-case letters, digits and dashes");
  if (!ds.label) fail("label is required");
  if (!["incremental", "snapshot"].includes(ds.mode)) fail('mode must be "incremental" or "snapshot"');
  if (!isIdentifier(ds.target?.table)) fail("target.table is not a valid identifier");
  if (!Array.isArray(ds.columns) || ds.columns.length === 0) fail("columns are required");

  for (const col of ds.columns) {
    if (!isIdentifier(col.source) || !isIdentifier(col.target)) fail(`column ${col.source}/${col.target} is not a valid identifier`);
    if (!COLUMN_TYPES.includes(col.type)) fail(`column ${col.source} has an unknown type "${col.type}"`);
  }

  if (!ds.source?.sql) {
    if (!isQualifiedIdentifier(ds.source?.table)) fail("source.table (or source.sql) is required");
    for (const name of ds.source.orderBy ?? []) if (!isIdentifier(name)) fail(`orderBy "${name}" is not a valid identifier`);
  }

  if (ds.mode === "incremental") {
    if (!ds.source.sql && !isIdentifier(ds.source.watermarkColumn)) fail("source.watermarkColumn is required for incremental datasets");
    const targets = ds.columns.map((c) => c.target);
    if (!Array.isArray(ds.target.keyColumns) || ds.target.keyColumns.length === 0) fail("target.keyColumns is required for incremental datasets");
    for (const key of ds.target.keyColumns) if (!targets.includes(key)) fail(`key column "${key}" is not among the target columns`);
  }
}

DATASETS.forEach(validateDataset);

export function getDataset(code) {
  return DATASETS.find((d) => d.code === code) ?? null;
}

export function listEnabledDatasets() {
  return DATASETS.filter((d) => d.enabled);
}
