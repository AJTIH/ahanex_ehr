// BIS worker: the ONLY process that fetches from the Oracle EHR (read-only) into the MySQL analytics
// database. The web app just queues requests (rule 14: extraction never runs in a web request).
//   - every 10 s  : takes the oldest queued fetch (manual "Fetch now" or nightly) and runs it, one at a time;
//   - every minute: queues the nightly fetch once it is due (default 01:30 hospital time, previous day + recheck)
//                   and records a heartbeat so the settings page can show the worker is alive.
// Usage: npm run bis:worker — keep it running (Windows service / pm2). Only one worker may run at a time.
import "dotenv/config";
import cron from "node-cron";
import { analyticsDb } from "../src/lib/bis/analytics-db.js";
import * as etlRepository from "../src/features/bis/repositories/etlRepository.js";
import { executeRun } from "../src/features/bis/services/etlRunner.js";
import { enqueueNightlyIfDue } from "../src/features/bis/services/etlScheduler.js";
import { SOURCE_TIME_ZONE } from "../src/features/bis/services/etlTime.js";

const log = (message) => console.log(`[${new Date().toISOString()}] ${message}`);

// A named MySQL lock held for the life of the process guarantees a single worker.
const lockConnection = await analyticsDb.getConnection();
const [[lock]] = await lockConnection.query("SELECT GET_LOCK('chams_bis_worker', 0) AS got");
if (Number(lock.got) !== 1) {
  console.error("Another BIS worker is already running — exiting.");
  process.exit(1);
}

const cut = await etlRepository.failStaleRunning("The worker restarted while this fetch was running.");
if (cut) log(`Marked ${cut} interrupted run(s) as failed.`);
log(`BIS worker started (nightly schedule uses ${SOURCE_TIME_ZONE}).`);

let running = false;

async function processQueue() {
  if (running) return;
  running = true;
  try {
    let run;
    while ((run = await etlRepository.claimNextQueued())) {
      log(`Run #${run.id} "${run.dataset_code}" started.`);
      await executeRun(run);
      const done = await etlRepository.getRun(run.id);
      log(`Run #${run.id} ${done.status}${done.error_message ? `: ${done.error_message}` : ""}.`);
    }
  } catch (error) {
    log(`Queue error: ${error.message}`);
  } finally {
    running = false;
  }
}

async function minuteTick() {
  try {
    await etlRepository.setSetting("worker_heartbeat_at", new Date().toISOString());
    const queued = await enqueueNightlyIfDue();
    if (queued) log(`Nightly fetch queued (${queued} dataset(s)).`);
  } catch (error) {
    log(`Schedule error: ${error.message}`);
  }
}

const queueTask = cron.schedule("*/10 * * * * *", processQueue);
const minuteTask = cron.schedule("* * * * *", minuteTick, { timezone: SOURCE_TIME_ZONE });
await minuteTick();
await processQueue();

async function shutdown(signal) {
  log(`${signal} received — stopping.`);
  queueTask.stop();
  minuteTask.stop();
  await new Promise((resolve) => {
    const wait = () => (running ? setTimeout(wait, 500) : resolve());
    wait();
  });
  await lockConnection.query("SELECT RELEASE_LOCK('chams_bis_worker')").catch(() => {});
  lockConnection.release();
  await analyticsDb.end();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
