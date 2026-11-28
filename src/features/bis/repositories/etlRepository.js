import { analyticsDb } from "../../../lib/bis/analytics-db.js";

// SQL only, against the BIS ANALYTICS database (never Oracle, never the operational DB). Plain module
// (no "@/" alias, no `server-only`) — shared by the web app and worker/. Table and column names passed to
// the bulk loaders come from validated dataset definitions, never from user input.

const db = analyticsDb;

// ---------------------------------------------------------------- runs

export async function listRuns({ days, limit, offset }, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, dataset_code, trigger_type, status, requested_by_user_id, requested_at, started_at, finished_at,
            window_from, window_to, rows_extracted, rows_loaded, error_message
       FROM etl_job_runs
      WHERE requested_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY)
      ORDER BY id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [days],
  );
  return rows;
}

export async function countRuns(days, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS total FROM etl_job_runs WHERE requested_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY)",
    [days],
  );
  return Number(row.total);
}

export async function getRun(id, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM etl_job_runs WHERE id = ?", [id]);
  return rows[0] ?? null;
}

export async function insertManualRun({ datasetCode, userId, from, to }, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO etl_job_runs (dataset_code, trigger_type, requested_by_user_id, requested_at, window_from, window_to)
     VALUES (?, 'MANUAL', ?, UTC_TIMESTAMP(3), ?, ?)`,
    [datasetCode, userId, from ?? null, to ?? null],
  );
  return result.insertId;
}

// One scheduled run per dataset per day — the unique key makes a second enqueue a harmless no-op.
export async function insertScheduledRun({ datasetCode, forDate, from, to }, conn = db) {
  const [result] = await conn.execute(
    `INSERT IGNORE INTO etl_job_runs (dataset_code, trigger_type, scheduled_for_date, requested_at, window_from, window_to)
     VALUES (?, 'SCHEDULED', ?, UTC_TIMESTAMP(3), ?, ?)`,
    [datasetCode, forDate, from ?? null, to ?? null],
  );
  return result.affectedRows === 1 ? result.insertId : null;
}

export async function hasActiveRun(datasetCode, conn = db) {
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS active FROM etl_job_runs WHERE dataset_code = ? AND status IN ('QUEUED','RUNNING')",
    [datasetCode],
  );
  return Number(row.active) > 0;
}

// Takes the oldest queued run whose dataset has nothing running, and marks it RUNNING (one at a time per dataset).
export async function claimNextQueued() {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      `SELECT r.* FROM etl_job_runs r
        WHERE r.status = 'QUEUED'
          AND NOT EXISTS (SELECT 1 FROM etl_job_runs x WHERE x.dataset_code = r.dataset_code AND x.status = 'RUNNING')
        ORDER BY r.requested_at, r.id
        LIMIT 1
        FOR UPDATE SKIP LOCKED`,
    );
    const run = rows[0];
    if (run) await conn.execute("UPDATE etl_job_runs SET status = 'RUNNING', started_at = UTC_TIMESTAMP(3) WHERE id = ?", [run.id]);
    await conn.commit();
    return run ?? null;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

export async function updateRunProgress(id, { rowsExtracted, rowsLoaded }, conn = db) {
  await conn.execute("UPDATE etl_job_runs SET rows_extracted = ?, rows_loaded = ? WHERE id = ?", [rowsExtracted, rowsLoaded, id]);
}

export async function finishRun(id, { status, rowsExtracted, rowsLoaded, error }, conn = db) {
  await conn.execute(
    `UPDATE etl_job_runs
        SET status = ?, finished_at = UTC_TIMESTAMP(3), rows_extracted = ?, rows_loaded = ?, error_message = ?
      WHERE id = ?`,
    [status, rowsExtracted, rowsLoaded, error ? String(error).slice(0, 1000) : null, id],
  );
}

// Only a still-QUEUED run can be cancelled; a running one is left to finish.
export async function cancelQueued(id, conn = db) {
  const [result] = await conn.execute(
    "UPDATE etl_job_runs SET status = 'CANCELLED', finished_at = UTC_TIMESTAMP(3) WHERE id = ? AND status = 'QUEUED'",
    [id],
  );
  return result.affectedRows === 1;
}

// On worker start: nothing can really be running, so anything marked RUNNING was cut off.
export async function failStaleRunning(reason, conn = db) {
  const [stale] = await conn.execute("SELECT id FROM etl_job_runs WHERE status = 'RUNNING'");
  for (const { id } of stale) {
    await addLog(id, "ERROR", reason, conn);
    await conn.execute(
      "UPDATE etl_job_runs SET status = 'FAILED', finished_at = UTC_TIMESTAMP(3), error_message = ? WHERE id = ?",
      [reason, id],
    );
  }
  return stale.length;
}

// ---------------------------------------------------------------- logs

export async function addLog(runId, level, message, conn = db) {
  await conn.execute("INSERT INTO etl_run_logs (run_id, logged_at, level, message) VALUES (?, UTC_TIMESTAMP(3), ?, ?)", [runId, level, String(message).slice(0, 1000)]);
}

export async function listLogs(runId, limit = 500, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, logged_at, level, message FROM etl_run_logs WHERE run_id = ? ORDER BY id LIMIT ${Number(limit)}`,
    [runId],
  );
  return rows;
}

// ---------------------------------------------------------------- watermarks

export async function listWatermarks(conn = db) {
  const [rows] = await conn.execute("SELECT * FROM etl_watermarks");
  return new Map(rows.map((row) => [row.dataset_code, row]));
}

export async function getWatermark(datasetCode, conn = db) {
  const [rows] = await conn.execute("SELECT * FROM etl_watermarks WHERE dataset_code = ?", [datasetCode]);
  return rows[0] ?? null;
}

export async function saveWatermark({ datasetCode, watermark, runId, rowsLoaded }, conn = db) {
  await conn.execute(
    `INSERT INTO etl_watermarks (dataset_code, last_success_watermark, last_success_at, last_run_id, last_rows_loaded)
     VALUES (?, ?, UTC_TIMESTAMP(3), ?, ?)
     ON DUPLICATE KEY UPDATE last_success_watermark = VALUES(last_success_watermark),
                             last_success_at = VALUES(last_success_at),
                             last_run_id = VALUES(last_run_id),
                             last_rows_loaded = VALUES(last_rows_loaded)`,
    [datasetCode, watermark ?? null, runId, rowsLoaded],
  );
}

// ---------------------------------------------------------------- settings

export async function getSettings(conn = db) {
  const [rows] = await conn.execute("SELECT setting_key, setting_value, updated_at FROM etl_settings");
  return Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
}

export async function setSetting(key, value, userId = null, conn = db) {
  await conn.execute(
    `INSERT INTO etl_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
    [key, String(value), userId],
  );
}

// ---------------------------------------------------------------- loading fetched data

const BATCH = 500;

function assertIdent(name) {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid identifier "${name}".`);
  return `\`${name}\``;
}

// Inserts rows, updating existing ones that share a unique key — re-running a window never duplicates.
export async function upsertRows(table, columns, rows, conn = db) {
  if (rows.length === 0) return 0;
  const cols = columns.map(assertIdent).join(", ");
  const updates = columns.map((c) => `${assertIdent(c)} = new_row.${assertIdent(c)}`).join(", ");
  for (let i = 0; i < rows.length; i += BATCH) {
    await conn.query(
      `INSERT INTO ${assertIdent(table)} (${cols}) VALUES ? AS new_row ON DUPLICATE KEY UPDATE ${updates}`,
      [rows.slice(i, i + BATCH)],
    );
  }
  return rows.length;
}

// Snapshot datasets: the target is replaced as a whole inside one transaction (analytics database only).
export async function replaceAllRows(table, columns, rows) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`DELETE FROM ${assertIdent(table)}`);
    await upsertRows(table, columns, rows, conn);
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

// ---------------------------------------------------------------- dashboard summaries

// The most recent run of every dataset (for the status table on the settings page).
export async function latestRunPerDataset(conn = db) {
  const [rows] = await conn.execute(
    `SELECT r.id, r.dataset_code, r.trigger_type, r.status, r.requested_at, r.started_at, r.finished_at,
            r.rows_extracted, r.rows_loaded, r.error_message
       FROM etl_job_runs r
       JOIN (SELECT dataset_code, MAX(id) AS last_id FROM etl_job_runs GROUP BY dataset_code) m ON m.last_id = r.id`,
  );
  return new Map(rows.map((row) => [row.dataset_code, row]));
}
