// Punch worker: the ONLY process that reads the ZK software's database (read-only) and copies new punches into Ahanex.
// Every 10 seconds it records a heartbeat, and polls when the Punch sync page says it is due (the interval has passed, or someone pressed "Run now").
// Usage: npm run punch:worker — keep it running (Windows service / pm2). Only one worker may run at a time.
// Runbook: doc/plan/runbook-punch-worker.md
// The ZK connection comes from .env (ZK_DB_*); no value is ever logged.
import "dotenv/config";
import cron from "node-cron";
import { db } from "@/lib/db/mysql";
import { createZkReader, zkConfigFromEnv } from "@/lib/zk/zk-readonly";
import { punchSyncService } from "@/features/attendance/services/punchSyncService";
import * as repository from "@/features/attendance/repositories/attendancePunchRepository";
import { isSyncDue } from "@/features/attendance/rules/sync-schedule";

const LOCK_NAME = "chams_punch_worker";
const log = (message) => console.log(`[${new Date().toISOString()}] ${message}`);

// A named MySQL lock held on a dedicated connection for the life of the process guarantees a single worker.
const lockConnection = await db.getConnection();
const [[lock]] = await lockConnection.query("SELECT GET_LOCK(?, 0) AS got", [LOCK_NAME]);
if (Number(lock.got) !== 1) {
  console.error("Another punch worker is already running - exiting.");
  process.exit(1);
}

const campusId = await repository.getCampusId();
if (!campusId) {
  console.error("There is no campus yet - run the seed first.");
  process.exit(1);
}
const cut = await punchSyncService.failStaleRuns(campusId);
if (cut) log(`Marked ${cut} interrupted run(s) as failed.`);
log("Punch worker started.");

let reader = null;
let running = false;
let stopping = false;
let lastNotConfiguredLog = 0;

async function tick() {
  if (running || stopping) return;
  running = true;
  try {
    await punchSyncService.heartbeat(campusId);
    const state = await punchSyncService.getWorkerState(campusId);
    if (!state) return;
    const due = isSyncDue({
      enabled: state.enabled,
      intervalMinutes: state.intervalMinutes,
      lastStartedAtMs: await punchSyncService.lastRunStartedAt(campusId),
      runRequestedAt: state.runRequestedAt,
      nowMs: Date.now(),
    });
    if (!due) return;

    let config;
    try {
      config = zkConfigFromEnv();
    } catch {
      if (due === "MANUAL") await punchSyncService.clearRunRequest(campusId); // the request cannot be served; do not keep asking
      if (Date.now() - lastNotConfiguredLog > 60_000) {
        log("The ZK database is not configured (ZK_DB_* in .env). Nothing was read.");
        lastNotConfiguredLog = Date.now();
      }
      return;
    }
    reader ??= createZkReader(config);
    if (due === "MANUAL") await punchSyncService.clearRunRequest(campusId);
    const result = await punchSyncService.runOnce({ campusId, reader, trigger: due });
    log(`Poll (${due}) ${result.status}: read ${result.rowsRead}, new ${result.rowsInserted}, matched ${result.rowsMatched}, unmatched ${result.rowsUnmatched}, bad clock ${result.rowsBadTime}.`);
  } catch (error) {
    log(`Tick error: ${error.message}`);
  } finally {
    running = false;
  }
}

const task = cron.schedule("*/10 * * * * *", tick);

// Orderly stop: no new ticks, wait for a running poll, release the lock, close both pools, then exit. Safe to call more than once.
async function shutdown(reason, code = 0) {
  if (stopping) return;
  stopping = true;
  log(`Stopping (${reason}).`);
  task.stop();
  for (let waited = 0; running && waited < 120; waited += 1) await new Promise((resolve) => setTimeout(resolve, 500));
  try {
    await lockConnection.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]);
    lockConnection.release();
    if (reader) await reader.close();
    await db.end();
  } catch (error) {
    log(`Shutdown error: ${error.message}`);
  }
  process.exit(code);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => log(`Unhandled rejection: ${reason?.message ?? "unknown"}`));
