import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { AppError, errors } from "@/lib/errors";
import { getDataset, DATASETS, listEnabledDatasets } from "@/features/bis/datasets";
import * as etlRepository from "@/features/bis/repositories/etlRepository";
import { DEFAULT_SETTINGS, readSchedule } from "@/features/bis/services/etlScheduler";
import { addDays, sourceDate, sourceDateTime, startOfDay } from "@/features/bis/services/etlTime";
import { fetchSettingsSchema, requestFetchSchema } from "@/features/bis/validations/bis-fetch-validation";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { auditService } from "@/services/auditService";

// Business rules for the BIS data-fetch page. The web app NEVER reads Oracle: "Fetch now" only queues a run
// in the analytics database, and the worker (worker/bis-worker.js) performs it (rule 14).

const PAGE_SIZE = 15;
const HISTORY_DAYS = 90;
const INITIAL_DAYS = 30; // first-ever "since last success" fetch looks this far back
const WORKER_ALIVE_SECONDS = 150; // the worker writes a heartbeat every minute

async function audit(actor, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry });
}

const iso = (value) => (value ? new Date(value).toISOString() : null);
const naive = (value) => (value ? new Date(value).toISOString().slice(0, 16).replace("T", " ") : null);

// "The analytics database is not set up / not reachable" is shown as a notice, not an error page.
function isSetupProblem(error) {
  return ["ER_BAD_DB_ERROR", "ER_NO_SUCH_TABLE", "ECONNREFUSED", "ER_ACCESS_DENIED_ERROR"].includes(error?.code);
}

function toRunView(row, usernames) {
  return {
    id: Number(row.id),
    datasetCode: row.dataset_code,
    datasetLabel: getDataset(row.dataset_code)?.label ?? row.dataset_code,
    trigger: row.trigger_type,
    status: row.status,
    requestedBy: row.requested_by_user_id ? (usernames.get(Number(row.requested_by_user_id)) ?? `user ${row.requested_by_user_id}`) : "Schedule",
    requestedAt: iso(row.requested_at),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    windowFrom: naive(row.window_from),
    windowTo: naive(row.window_to),
    rowsExtracted: Number(row.rows_extracted),
    rowsLoaded: Number(row.rows_loaded),
    error: row.error_message,
  };
}

export const bisFetchService = {
  async getOverview(actor, { page = 1 } = {}) {
    await requirePermission(actor, "BIS.FETCH.VIEW");
    const canRun = hasPermission(actor, "BIS.FETCH.RUN");
    const canManage = hasPermission(actor, "BIS.FETCH.MANAGE");

    try {
      const offset = (Math.max(1, page) - 1) * PAGE_SIZE;
      const [settings, watermarks, latest, runs, total] = await Promise.all([
        etlRepository.getSettings(),
        etlRepository.listWatermarks(),
        etlRepository.latestRunPerDataset(),
        etlRepository.listRuns({ days: HISTORY_DAYS, limit: PAGE_SIZE, offset }),
        etlRepository.countRuns(HISTORY_DAYS),
      ]);

      const userIds = [...new Set(runs.map((r) => r.requested_by_user_id).filter(Boolean).map(Number))];
      const usernames = await userAdminRepository.findUsernames(userIds);

      const heartbeat = settings.worker_heartbeat_at ? new Date(settings.worker_heartbeat_at) : null;
      const workerOnline = Boolean(heartbeat) && Date.now() - heartbeat.getTime() < WORKER_ALIVE_SECONDS * 1000;

      return {
        available: true,
        canRun,
        canManage,
        schedule: readSchedule(settings),
        worker: { online: workerOnline, lastSeen: iso(heartbeat) },
        datasets: DATASETS.map((ds) => {
          const wm = watermarks.get(ds.code);
          const last = latest.get(ds.code);
          return {
            code: ds.code,
            label: ds.label,
            description: ds.description,
            mode: ds.mode,
            enabled: ds.enabled,
            dataUpTo: naive(wm?.last_success_watermark),
            lastSuccessAt: iso(wm?.last_success_at),
            lastRows: wm ? Number(wm.last_rows_loaded) : null,
            lastStatus: last?.status ?? null,
            lastRunAt: iso(last?.requested_at),
            lastError: last?.status === "FAILED" ? last.error_message : null,
          };
        }),
        runs: runs.map((r) => toRunView(r, usernames)),
        pagination: { page: Math.max(1, page), pageSize: PAGE_SIZE, total, days: HISTORY_DAYS },
      };
    } catch (error) {
      if (!isSetupProblem(error)) throw error;
      return { available: false, canRun, canManage };
    }
  },

  // Queues a fetch for one dataset (or all enabled ones). Nothing is read from Oracle here.
  async requestRun(actor, input) {
    await requirePermission(actor, "BIS.FETCH.RUN");
    const data = requestFetchSchema.parse(input);

    const targets = data.datasetCode === "ALL" ? listEnabledDatasets() : [getDataset(data.datasetCode)].filter(Boolean);
    if (targets.length === 0) throw errors.validation("Choose a dataset that exists.");
    if (data.datasetCode !== "ALL" && !targets[0].enabled) throw errors.validation("This dataset is switched off.");

    const settings = readSchedule(await etlRepository.getSettings());
    const now = sourceDateTime();
    const queued = [];
    const skipped = [];

    for (const dataset of targets) {
      if (await etlRepository.hasActiveRun(dataset.code)) {
        skipped.push(dataset.label);
        continue;
      }

      let from = null;
      let to = null;
      if (dataset.mode === "incremental") {
        if (data.mode === "range") {
          from = `${data.fromDate} 00:00:00`;
          const endOfRange = addDays(`${data.toDate} 00:00:00`, 1);
          to = endOfRange < now ? endOfRange : now;
          if (from >= to) throw errors.validation("That date range is in the future.");
        } else {
          const watermark = await etlRepository.getWatermark(dataset.code);
          from = watermark?.last_success_watermark
            ? addDays(startOfDay(new Date(watermark.last_success_watermark).toISOString().slice(0, 10)), -settings.recheckDays)
            : addDays(startOfDay(sourceDate()), -INITIAL_DAYS);
          to = now;
        }
      }

      const runId = await etlRepository.insertManualRun({ datasetCode: dataset.code, userId: actor.id, from, to });
      await etlRepository.addLog(runId, "INFO", `Queued by ${actor.username} from the settings page.`);
      await audit(actor, {
        eventType: "BIS_FETCH_REQUESTED",
        entityType: "etl_job_runs",
        entityId: runId,
        summary: `Requested BIS fetch of ${dataset.label}`,
        newValues: { dataset: dataset.code, mode: data.mode, from, to },
      });
      queued.push(dataset.label);
    }

    return { queued, skipped };
  },

  async cancelRun(actor, runId) {
    await requirePermission(actor, "BIS.FETCH.RUN");
    const run = await etlRepository.getRun(Number(runId));
    if (!run) throw new AppError("Fetch run not found.", { code: "NOT_FOUND", status: 404 });
    if (!(await etlRepository.cancelQueued(run.id))) throw errors.conflict("Only a fetch that is still waiting can be cancelled.");
    await etlRepository.addLog(run.id, "WARN", `Cancelled by ${actor.username}.`);
    await audit(actor, {
      eventType: "BIS_FETCH_CANCELLED",
      entityType: "etl_job_runs",
      entityId: run.id,
      summary: `Cancelled queued BIS fetch of ${run.dataset_code}`,
    });
  },

  async saveSettings(actor, input) {
    await requirePermission(actor, "BIS.FETCH.MANAGE");
    const data = fetchSettingsSchema.parse(input);
    const before = readSchedule(await etlRepository.getSettings());

    await etlRepository.setSetting("nightly_enabled", data.nightlyEnabled ? "1" : "0", actor.id);
    await etlRepository.setSetting("nightly_time", data.nightlyTime, actor.id);
    await etlRepository.setSetting("recheck_days", String(data.recheckDays), actor.id);

    await audit(actor, {
      eventType: "BIS_FETCH_SETTINGS_CHANGED",
      entityType: "etl_settings",
      summary: "Changed the BIS nightly fetch settings",
      oldValues: { enabled: before.enabled, time: before.time, recheckDays: before.recheckDays },
      newValues: { enabled: data.nightlyEnabled, time: data.nightlyTime, recheckDays: data.recheckDays },
    });
  },

  async getRunLogs(actor, runId) {
    await requirePermission(actor, "BIS.FETCH.VIEW");
    const logs = await etlRepository.listLogs(Number(runId));
    return logs.map((row) => ({ id: Number(row.id), time: iso(row.logged_at), level: row.level, message: row.message }));
  },

  defaults: DEFAULT_SETTINGS,
};
