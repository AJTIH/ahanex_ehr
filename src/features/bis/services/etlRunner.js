import { withOracleReadOnly } from "../../../lib/bis/oracle-readonly.js";
import { getDataset } from "../datasets/index.js";
import { buildSelect, toMysqlValue } from "../datasets/query-builder.js";
import * as etlRepository from "../repositories/etlRepository.js";
import { dayChunks } from "./etlTime.js";

// Runs ONE fetch: reads from Oracle (read-only, through withOracleReadOnly) and loads MySQL. Plain module
// (no "@/" alias, no `server-only`) — it runs inside worker/, never inside a web request (rule 14).
// Every step is written to etl_run_logs so the settings page can show what happened.

const MAX_ROWS_PER_CHUNK = 500000; // a day with more rows than this stops the run instead of exhausting memory

function mapRows(dataset, oracleRows) {
  return oracleRows.map((row) => dataset.columns.map((col) => toMysqlValue(col.type, row[col.source.toUpperCase()])));
}

function firstLine(error) {
  return String(error?.message ?? error).split("\n")[0].slice(0, 900);
}

export async function executeRun(run) {
  const log = (level, message) => etlRepository.addLog(run.id, level, message);
  const stats = { extracted: 0, loaded: 0 };

  try {
    const dataset = getDataset(run.dataset_code);
    if (!dataset) throw new Error(`Unknown dataset "${run.dataset_code}".`);

    await log("INFO", `Started "${dataset.label}" (${run.trigger_type.toLowerCase()}).`);
    const { sql } = buildSelect(dataset);
    const targetColumns = dataset.columns.map((c) => c.target);

    await withOracleReadOnly(async ({ query, serverVersion }) => {
      await log("INFO", `Connected to Oracle ${serverVersion} (read-only).`);

      if (dataset.mode === "snapshot") {
        const rows = await query(sql);
        stats.extracted = rows.length;
        stats.loaded = await etlRepository.replaceAllRows(dataset.target.table, targetColumns, mapRows(dataset, rows));
        await log("INFO", `Snapshot: ${rows.length} row(s) read, ${stats.loaded} loaded into ${dataset.target.table}.`);
        return;
      }

      const from = toNaive(run.window_from);
      const to = toNaive(run.window_to);
      if (!from || !to) throw new Error("This run has no date window.");
      await log("INFO", `Window ${from} to ${to} (hospital time).`);

      for (const [chunkFrom, chunkTo] of dayChunks(from, to)) {
        const rows = await query(sql, { from_ts: chunkFrom, to_ts: chunkTo });
        if (rows.length > MAX_ROWS_PER_CHUNK) {
          throw new Error(`${rows.length} rows for ${chunkFrom.slice(0, 10)} exceeds the ${MAX_ROWS_PER_CHUNK} row limit per day.`);
        }
        const loaded = await etlRepository.upsertRows(dataset.target.table, targetColumns, mapRows(dataset, rows));
        stats.extracted += rows.length;
        stats.loaded += loaded;
        await etlRepository.updateRunProgress(run.id, { rowsExtracted: stats.extracted, rowsLoaded: stats.loaded });
        await log("INFO", `${chunkFrom.slice(0, 10)}: ${rows.length} row(s) read, ${loaded} upserted.`);
      }
    });

    await etlRepository.saveWatermark({
      datasetCode: dataset.code,
      watermark: dataset.mode === "incremental" ? run.window_to : null,
      runId: run.id,
      rowsLoaded: stats.loaded,
    });
    await etlRepository.finishRun(run.id, { status: "SUCCESS", rowsExtracted: stats.extracted, rowsLoaded: stats.loaded });
    await log("INFO", `Finished: ${stats.extracted} row(s) read, ${stats.loaded} loaded.`);
  } catch (error) {
    const message = firstLine(error);
    await log("ERROR", message).catch(() => {});
    await etlRepository.finishRun(run.id, { status: "FAILED", rowsExtracted: stats.extracted, rowsLoaded: stats.loaded, error: message });
  }
}

// MySQL returns the naive window as a Date read as UTC; turn it back into the same wall-clock string.
function toNaive(value) {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 19).replace("T", " ");
  return value.toISOString().slice(0, 19).replace("T", " ");
}
