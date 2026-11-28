// Payroll worker: the ONLY process that calculates payroll runs (design doc/plan/design-hr-payroll-generation.md 4.3 and 9).
// "Start run" on the Payroll generation screen only locks the month and queues the run; every 10 seconds this worker records a heartbeat and
// works through the queued runs, one chunk of employees at a time (payrollRunJob.runNext), until nothing is left.
// Usage: npm run payroll:worker — keep it running (Windows service / pm2). Only one worker may run at a time.
// Runbook: doc/plan/runbook-payroll-worker.md
import "dotenv/config";
import cron from "node-cron";
import { db } from "@/lib/db/mysql";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import { payrollRunJob } from "@/features/payroll/services/payrollRunJob";

const TIME_ZONE = "Asia/Kolkata";
const HEARTBEAT_KEY = "payroll_worker_heartbeat_at";
const LOCK_NAME = "chams_payroll_worker";
const MAX_STEPS_PER_TICK = 10_000; // a guard only: 4,000 employees are 40 chunks

const log = (message) => console.log(`[${new Date().toISOString()}] ${message}`);

// A named MySQL lock held on a dedicated connection for the life of the process guarantees a single worker.
const lockConnection = await db.getConnection();
const [[lock]] = await lockConnection.query("SELECT GET_LOCK(?, 0) AS got", [LOCK_NAME]);
if (Number(lock.got) !== 1) {
  console.error("Another payroll worker is already running - exiting.");
  process.exit(1);
}

// The previous process died in the middle of a run: back to QUEUED, it resumes after the last stored employee (never from the start, never twice).
const requeued = await payrollRunJob.requeueInterrupted();
if (requeued) log(`Put ${requeued} interrupted payroll run(s) back in the queue.`);
log("Payroll worker started (checks for queued runs every 10 seconds).");

let running = false;
let stopping = false;
let task = null;

// Orderly stop: no new ticks, wait for the chunk in progress, release the lock, close the pool, then exit. Safe to call more than once.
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
    log("Payroll worker stopped.");
  } catch (error) {
    console.error(`[${new Date().toISOString()}] Shutdown error: ${error.message}`);
  } finally {
    process.exit(code);
  }
}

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
  void shutdown("Lost the payroll worker lock", 1);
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

async function heartbeat() {
  try {
    await appSettingsRepository.upsertSetting({ key: HEARTBEAT_KEY, value: new Date().toISOString(), updatedBy: null });
  } catch (error) {
    log(`Heartbeat error: ${error.message}`);
  }
}

async function tick() {
  if (stopping) return;
  await heartbeat(); // before the running check: a long run must not look like a dead worker
  if (!(await lockStillHeld())) {
    log("Lost the payroll worker lock - stopping.");
    void shutdown("Lost the payroll worker lock", 1);
    return;
  }
  if (running || stopping) return;
  running = true;
  let steps = 0;
  try {
    // One chunk per step; stop between chunks when asked to shut down (the chunk in progress is finished first).
    while (!stopping && steps < MAX_STEPS_PER_TICK) {
      const { ran } = await payrollRunJob.runNext(new Date());
      if (!ran) break;
      steps += 1;
      if (steps % 10 === 0) await heartbeat();
    }
    if (steps > 0) log(`Payroll run step(s) done this tick: ${steps}.`);
  } catch (error) {
    log(`Tick error: ${error.message}`);
  } finally {
    running = false;
  }
}

// node-cron's six-field form: every 10 seconds.
task = cron.schedule("*/10 * * * * *", tick, { timezone: TIME_ZONE });
await tick();
