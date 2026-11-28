import { listEnabledDatasets } from "../datasets/index.js";
import * as etlRepository from "../repositories/etlRepository.js";
import { nightlyWindow, sourceDate, sourceHourMinute } from "./etlTime.js";

// Decides whether the nightly fetch is due and queues it. Plain module (no "@/" alias) — used by worker/.
// Idempotent: the unique (dataset, day) key means however many times this runs, each dataset is queued at
// most once per day. If the worker was down at the scheduled time it catches up as soon as it is back
// (later the same day).

export const DEFAULT_SETTINGS = { nightly_enabled: "1", nightly_time: "01:30", recheck_days: "3" };

export function readSchedule(settings) {
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  return {
    enabled: merged.nightly_enabled === "1",
    time: merged.nightly_time,
    recheckDays: Number(merged.recheck_days),
  };
}

// Returns the number of runs queued.
export async function enqueueNightlyIfDue(now = new Date()) {
  const schedule = readSchedule(await etlRepository.getSettings());
  if (!schedule.enabled) return 0;
  if (sourceHourMinute(now) < schedule.time) return 0; // "HH:MM" strings compare correctly

  const today = sourceDate(now);
  let queued = 0;

  for (const dataset of listEnabledDatasets()) {
    const window = dataset.mode === "incremental" ? nightlyWindow(today, schedule.recheckDays) : { from: null, to: null };
    const id = await etlRepository.insertScheduledRun({ datasetCode: dataset.code, forDate: today, from: window.from, to: window.to });
    if (id) {
      await etlRepository.addLog(id, "INFO", `Queued by the nightly schedule (${schedule.time} hospital time).`);
      queued += 1;
    }
  }
  return queued;
}
