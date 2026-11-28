import "server-only";
import { db } from "@/lib/db/mysql";
import { isDuplicateEntryError } from "@/lib/errors";

// SQL only for job_runs (migration 0047): one row per job per hospital day; since 0057 a job may run several times a day (run_key).

// Inserts the run. Returns its id, or null when the day's run already exists (a second tick, a second process).
export async function claimRun(jobName, runDate, conn = db) {
  try {
    const [result] = await conn.execute("INSERT INTO job_runs (job_name, run_date) VALUES (?, ?)", [jobName, runDate]);
    return result.insertId;
  } catch (error) {
    if (isDuplicateEntryError(error)) return null;
    throw error;
  }
}

export async function finishRun(id, { status, summary = null, errorMessage = null }, conn = db) {
  await conn.execute("UPDATE job_runs SET status = ?, finished_at = UTC_TIMESTAMP(3), summary = ?, error_message = ? WHERE id = ?", [
    status,
    summary === null ? null : JSON.stringify(summary),
    errorMessage === null ? null : String(errorMessage).slice(0, 500),
    id,
  ]);
}

// Every campus the worker serves.
export async function listActiveCampusIds(conn = db) {
  const [rows] = await conn.execute("SELECT id FROM campuses WHERE is_active = 1 ORDER BY id");
  return rows.map((row) => Number(row.id));
}

// Marks runs left RUNNING by a process that died as FAILED. Returns how many.
export async function failStaleRunning(jobName, message, conn = db) {
  const [result] = await conn.execute(
    "UPDATE job_runs SET status = 'FAILED', finished_at = UTC_TIMESTAMP(3), error_message = ? WHERE job_name = ? AND status = 'RUNNING'",
    [String(message).slice(0, 500), jobName],
  );
  return result.affectedRows;
}

// The newest hospital day the job has a run for (any status), as "YYYY-MM-DD", or null.
export async function latestRunDate(jobName, conn = db) {
  const [rows] = await conn.execute("SELECT DATE_FORMAT(MAX(run_date), '%Y-%m-%d') AS d FROM job_runs WHERE job_name = ?", [jobName]);
  return rows[0]?.d ?? null;
}

// The newest run of the job (any status) for the policy page: { runDate, status, finishedAt, summary } or null.
export async function latestRun(jobName, conn = db) {
  const [rows] = await conn.execute(
    "SELECT DATE_FORMAT(run_date, '%Y-%m-%d') AS run_date, status, finished_at, summary FROM job_runs WHERE job_name = ? ORDER BY run_date DESC LIMIT 1",
    [jobName],
  );
  const row = rows[0];
  if (!row) return null;
  const summary = typeof row.summary === "string" ? JSON.parse(row.summary) : (row.summary ?? null); // mysql2 returns JSON already parsed
  return { runDate: row.run_date, status: row.status, finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null, summary };
}

// ---- jobs that run several times a day (migration 0057: run_key) ----

// Inserts one run of a job that runs several times a day (the approval reminder job: every 30 minutes and on a button). `runKey`
// tells the runs of one day apart (e.g. "slot:09:30" for the worker, "manual:<ms>:<user>" for the button). Returns the id, or null
// when that exact run already exists (a second process took the same slot).
export async function claimKeyedRun(jobName, runDate, runKey, conn = db) {
  try {
    const [result] = await conn.execute("INSERT INTO job_runs (job_name, run_date, run_key) VALUES (?, ?, ?)", [jobName, runDate, String(runKey).slice(0, 40)]);
    return result.insertId;
  } catch (error) {
    if (isDuplicateEntryError(error)) return null;
    throw error;
  }
}

// The newest runs of a job (any status), newest first: [{ id, runKey, status, startedAt, finishedAt, summary, errorMessage }].
export async function listRecentRuns(jobName, limit = 10, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, run_key, status, started_at, finished_at, summary, error_message FROM job_runs WHERE job_name = ? ORDER BY id DESC LIMIT ${Math.min(Math.max(Number(limit) || 10, 1), 50)}`,
    [jobName],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    runKey: row.run_key,
    status: row.status,
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    summary: typeof row.summary === "string" ? JSON.parse(row.summary) : (row.summary ?? null),
    errorMessage: row.error_message ?? null,
  }));
}
