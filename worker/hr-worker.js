// HR worker: the ONLY process that runs the daily HR automation (scheduled renewals, probation auto-confirm, Trainee/NATS auto-close).
// Every minute it records a heartbeat and, once the hospital clock reaches hr.worker_time and today has not run yet, calls runHrDaily().
// Usage: npm run hr:worker — keep it running (Windows service / pm2). Only one worker may run at a time.
// Runbook: doc/plan/runbook-hr-worker.md
import "dotenv/config";
import cron from "node-cron";
import { db } from "@/lib/db/mysql";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import * as jobRunRepository from "@/features/employee/repositories/jobRunRepository";
import { runHrDaily, JOB_NAME } from "@/features/employee/services/hrDailyJob";
import { isDailyRunDue } from "@/features/employee/services/hrWorkerSchedule";
import { hrPolicyService } from "@/features/hr-policy/services/hrPolicyService";

const TIME_ZONE = "Asia/Kolkata";
const HEARTBEAT_KEY = "hr_worker_heartbeat_at";
const LOCK_NAME = "chams_hr_worker";

const log = (message) => console.log(`[${new Date().toISOString()}] ${message}`);

// A named MySQL lock held on a dedicated connection for the life of the process guarantees a single worker.
const lockConnection = await db.getConnection();
const [[lock]] = await lockConnection.query("SELECT GET_LOCK(?, 0) AS got", [LOCK_NAME]);
if (Number(lock.got) !== 1) {
  console.error("Another HR worker is already running - exiting.");
  process.exit(1);
}

const cut = await jobRunRepository.failStaleRunning(JOB_NAME, "The worker restarted while this run was in progress.");
if (cut) log(`Marked ${cut} interrupted run(s) as failed.`);
let lastRunDate = await jobRunRepository.latestRunDate(JOB_NAME);
log(`HR worker started (schedule uses ${TIME_ZONE}; last run day: ${lastRunDate ?? "none"}).`);

let running = false;
let stopping = false;
let task = null;

// Orderly stop: no new ticks, wait for a running job, release the lock, close the pool, then exit. Safe to call more than once.
async function shutdown(reason, code = 0) {
  if (stopping) return;
  stopping = true;
  try {
    log(`${reason} - stopping.`);
    task?.stop();
    await new Promise((resolve) => {
      const wait = () => (running ? setTimeout(wait, 500) : resolve());
      wait();
    });
    await lockConnection.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]).catch(() => {});
    try {
      lockConnection.release();
    } catch {
      // the connection may already be broken
    }
    await db.end().catch(() => {});
    log("HR worker stopped.");
  } catch (error) {
    console.error(`[${new Date().toISOString()}] Shutdown error: ${error.message}`);
  } finally {
    process.exit(code);
  }
}

// Registered before the first tick so a catch-up run is never killed mid-way by an unhandled signal.
process.on("SIGINT", () => void shutdown("SIGINT received"));
process.on("SIGTERM", () => void shutdown("SIGTERM received"));
process.on("unhandledRejection", (error) => {
  log(`Unhandled rejection: ${error?.message ?? error}`);
  void shutdown("Unhandled rejection", 1);
});
process.on("uncaughtException", (error) => {
  log(`Uncaught exception: ${error?.message ?? error}`);
  void shutdown("Uncaught exception", 1);
});
lockConnection.on("error", (error) => {
  log(`Lock connection error: ${error.message}`);
  void shutdown("Lost the HR worker lock", 1);
});

// The lock lives only as long as its connection; if MySQL closed it (idle timeout) another copy could start. Stop at once.
async function lockStillHeld() {
  try {
    const [[row]] = await lockConnection.query("SELECT IS_USED_LOCK(?) = CONNECTION_ID() AS held", [LOCK_NAME]);
    return Number(row.held) === 1;
  } catch {
    return false;
  }
}

async function tick() {
  if (stopping) return;
  const now = new Date();
  try {
    // Before the running check: a long run must not look like a dead worker.
    await appSettingsRepository.upsertSetting({ key: HEARTBEAT_KEY, value: now.toISOString(), updatedBy: null });
  } catch (error) {
    log(`Heartbeat error: ${error.message}`);
  }
  if (!(await lockStillHeld())) {
    log("Lost the HR worker lock - stopping.");
    void shutdown("Lost the HR worker lock", 1);
    return;
  }
  if (running || stopping) return;
  running = true;
  try {
    const { workerTime } = await hrPolicyService.getPolicy(); // read every tick: a changed time applies without a restart
    if (!isDailyRunDue({ now, workerTime, lastRunDate })) return;
    log(`Daily HR run due (worker time ${workerTime}) - starting.`);
    const result = await runHrDaily({ now });
    lastRunDate = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    if (!result.ran) log("Today's run was already taken by another process - skipping.");
    else log(`Daily HR run finished: ${result.status}. ${JSON.stringify(result.summary)}`);
  } catch (error) {
    log(`Tick error: ${error.message}`);
  } finally {
    running = false;
  }
}

task = cron.schedule("* * * * *", tick, { timezone: TIME_ZONE });
await tick();
