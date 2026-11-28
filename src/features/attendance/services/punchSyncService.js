import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { isZkConfigured } from "@/lib/zk/zk-readonly";
import { auditService } from "@/services/auditService";
import * as repository from "@/features/attendance/repositories/attendancePunchRepository";
import { planBatch } from "@/features/attendance/rules/zk-punch";
import { GENERIC_SOURCE_ERROR, PUNCH_BATCH_SIZE, PUNCH_MAX_BATCHES, RUN_STATUS, RUN_TRIGGER, WORKER_ALIVE_SECONDS, ZK_LOCAL_OFFSET_MINUTES } from "@/features/attendance/constants/attendance-constants";
import { punchSyncSettingsSchema, runsPageSchema, terminalCountsSchema } from "@/features/attendance/validations/punch-sync-validation";

// The copy of punches from the ZK software's database (read only) into attendance_punches, and the Settings -> HRM -> Punch sync page's reads and
// writes. runOnce() is the worker's unit and has no actor (it is not a user action: its record is attendance_sync_runs). Everything else needs
// HR.PUNCHSYNC.VIEW / EDIT held for the whole campus. A user change writes an audit row inside its transaction; the audit rows carry the settings,
// never a credential. No message stored or shown ever carries the ZK host, user, password or SQL: only GENERIC_SOURCE_ERROR or a fixed sentence.

const VIEW = "HR.PUNCHSYNC.VIEW";
const EDIT = "HR.PUNCHSYNC.EDIT";
const ENTITY = "attendance_sync_state";
const NO_COUNTS = Object.freeze({ rowsRead: 0, rowsInserted: 0, rowsMatched: 0, rowsUnmatched: 0, rowsBadTime: 0 });
const SYNC_FAILED = "The punch sync failed. See the worker log.";

const campusDayBoundsUtc = (nowMs) => {
  const local = new Date(nowMs + ZK_LOCAL_OFFSET_MINUTES * 60_000);
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - ZK_LOCAL_OFFSET_MINUTES * 60_000;
  const text = (ms) => new Date(ms).toISOString().replace("T", " ").replace("Z", "");
  return { dayStartUtc: text(start), dayEndUtc: text(start + 86_400_000) };
};

// The right must be held for the whole campus: a scoped grant never opens it.
async function requireCampusWide(actor, code) {
  if (!actor) throw errors.unauthenticated();
  const scope = await requireScope(actor, code);
  if (!scope.all) throw errors.forbidden();
}

const safeMessage = (error) => (error?.message === GENERIC_SOURCE_ERROR || error?.cause ? GENERIC_SOURCE_ERROR : SYNC_FAILED);
const newestUsable = (punches) => punches.filter((p) => p.matchStatus !== "BAD_TIME").reduce((max, p) => (max === null || p.punchedAt > max ? p.punchedAt : max), null);

async function audit(actor, conn, ip, entry) {
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: ENTITY, ...entry }, conn);
}

export const punchSyncService = {
  // One poll of the ZK database. `reader` is createZkReader(...) (injected so tests use a stand-in table). Never throws for a source problem: the
  // run is recorded FAILED with a generic message and the watermark stays where it was, so the next poll reads the same rows.
  async runOnce({ campusId, reader, trigger = RUN_TRIGGER.SCHEDULE, nowMs = Date.now() }) {
    const state = await repository.getState(campusId);
    if (!state) throw new Error("There is no attendance sync state for this campus.");
    if (!state.enabled && trigger === RUN_TRIGGER.SCHEDULE) return { status: RUN_STATUS.SKIPPED, ...NO_COUNTS };

    const runId = await repository.createRun(campusId, trigger);
    const totals = { ...NO_COUNTS };
    try {
      let watermark = state.lastSourceId;
      if (watermark === null) {
        // First import: start just before the first row uploaded on the start day; nothing older is copied.
        const first = await reader.firstIdAtOrAfter(state.startDate);
        watermark = first === null ? await reader.maxId() : Math.max(first - 1, 0);
        await repository.updateState(campusId, { lastSourceId: watermark });
      }

      for (let batch = 0; batch < PUNCH_MAX_BATCHES; batch += 1) {
        const rows = await reader.readAfter(watermark, PUNCH_BATCH_SIZE);
        if (rows.length === 0) break;
        const matches = await repository.findEmploymentIdsByEmpNo(campusId, rows.map((r) => String(r.emp_code ?? "").trim()));
        const plan = planBatch(rows, matches, nowMs);
        const fromSourceId = watermark;
        // The punches, the devices, the watermark and the run's counts move together or not at all.
        const inserted = await withTransaction(async (conn) => {
          const added = await repository.insertPunches(campusId, plan.punches, conn);
          await repository.upsertTerminals(campusId, plan.terminals, conn);
          await repository.updateState(campusId, { lastSourceId: plan.toSourceId }, undefined, conn);
          const newest = newestUsable(plan.punches);
          if (newest) await repository.advanceLastPunch(campusId, newest, conn);
          await repository.addRunBatch(
            runId,
            { fromSourceId, toSourceId: plan.toSourceId, read: plan.counts.read, inserted: added, matched: plan.counts.matched, unmatched: plan.counts.unmatched, badTime: plan.counts.badTime },
            conn,
          );
          return added;
        });
        watermark = plan.toSourceId;
        totals.rowsRead += plan.counts.read;
        totals.rowsInserted += inserted;
        totals.rowsMatched += plan.counts.matched;
        totals.rowsUnmatched += plan.counts.unmatched;
        totals.rowsBadTime += plan.counts.badTime;
        if (rows.length < PUNCH_BATCH_SIZE) break;
      }

      // Employees added to Ahanex after their punches arrived: those punches match now.
      const rematched = await withTransaction(async (conn) => {
        const changed = await repository.rematchUnmatched(campusId, conn);
        if (changed > 0) await repository.addRunRematch(runId, changed, conn);
        return changed;
      });
      totals.rowsMatched += rematched;
      await repository.finishRun(runId, { status: RUN_STATUS.OK });
      return { status: RUN_STATUS.OK, ...totals };
    } catch (error) {
      await repository.finishRun(runId, { status: RUN_STATUS.FAILED, errorMessage: safeMessage(error) });
      return { status: RUN_STATUS.FAILED, ...totals };
    }
  },

  // Worker helpers (no actor).
  async heartbeat(campusId) {
    await repository.updateState(campusId, { heartbeatAt: "NOW" });
  },
  async clearRunRequest(campusId) {
    await repository.updateState(campusId, { runRequestedAt: null });
  },
  async failStaleRuns(campusId) {
    return repository.failStaleRunning(campusId, "The worker restarted while this run was in progress.");
  },
  getWorkerState(campusId) {
    return repository.getState(campusId);
  },
  lastRunStartedAt(campusId) {
    return repository.lastRunStartedAt(campusId);
  },

  // The Punch sync page: settings, worker, source, numbers and devices (the runs come from listRuns, paged). Never a credential.
  async getStatus(actor, { nowMs = Date.now() } = {}) {
    await requireCampusWide(actor, VIEW);
    const campusId = actor.activeCampusId;
    const [state, lastOk, terminals, numbers] = await Promise.all([
      repository.getState(campusId),
      repository.lastOkRunAt(campusId),
      repository.listTerminals(campusId),
      repository.stats(campusId, campusDayBoundsUtc(nowMs)),
    ]);
    if (!state) throw errors.notFound("The punch sync is not set up for this campus.");
    const workerAlive = Boolean(state.heartbeatAt) && nowMs - new Date(state.heartbeatAt).getTime() < WORKER_ALIVE_SECONDS * 1000;
    const stale = state.enabled && workerAlive && (lastOk === null || nowMs - new Date(lastOk).getTime() > 3 * state.intervalMinutes * 60_000);
    return { configured: isZkConfigured(), state, workerAlive, stale, stats: numbers, terminals };
  },

  async saveSettings(actor, input) {
    await requireCampusWide(actor, EDIT);
    const data = punchSyncSettingsSchema.parse(input);
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const state = await repository.lockState(actor.activeCampusId, conn);
      if (!state) throw errors.notFound("The punch sync is not set up for this campus.");
      if (state.lastSourceId !== null && data.startDate !== state.startDate) throw errors.validation("The start day cannot change after the first import.");
      await repository.updateState(actor.activeCampusId, { enabled: data.enabled, intervalMinutes: data.intervalMinutes, startDate: data.startDate }, actor.id, conn);
      await audit(actor, conn, ip, {
        entityId: state.id,
        eventType: "PUNCH_SYNC_SETTINGS_CHANGED",
        summary: `Punch sync ${data.enabled ? "switched on" : "switched off"}, every ${data.intervalMinutes} minute(s), first day ${data.startDate}`,
        oldValues: { enabled: state.enabled, intervalMinutes: state.intervalMinutes, startDate: state.startDate },
        newValues: { enabled: data.enabled, intervalMinutes: data.intervalMinutes, startDate: data.startDate },
      });
      return { ok: true };
    });
  },

  // Asks the worker to poll now (it checks every few seconds). Refused while the ZK settings are missing.
  async requestRun(actor) {
    await requireCampusWide(actor, EDIT);
    if (!isZkConfigured()) throw errors.validation("The ZK database is not configured. Set the ZK_DB values in .env first.");
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const state = await repository.lockState(actor.activeCampusId, conn);
      if (!state) throw errors.notFound("The punch sync is not set up for this campus.");
      await repository.updateState(actor.activeCampusId, { runRequestedAt: "NOW" }, actor.id, conn);
      await audit(actor, conn, ip, { entityId: state.id, eventType: "PUNCH_SYNC_RUN_REQUESTED", summary: "A punch sync run was requested", newValues: {} });
      return { ok: true };
    });
  },

  async setTerminalCounts(actor, input) {
    await requireCampusWide(actor, EDIT);
    const data = terminalCountsSchema.parse(input);
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const terminal = await repository.getTerminal(actor.activeCampusId, data.terminalId, conn);
      if (!terminal) throw errors.notFound("Device not found.");
      if (terminal.countsForAttendance === data.countsForAttendance) return { ok: true };
      await repository.setTerminalCounts(actor.activeCampusId, terminal.id, data.countsForAttendance, actor.id, conn);
      await audit(actor, conn, ip, {
        entityType: "attendance_terminals",
        entityId: terminal.id,
        eventType: "PUNCH_TERMINAL_CHANGED",
        summary: `Device ${terminal.terminalSn} ${data.countsForAttendance ? "now counts" : "no longer counts"} for attendance`,
        oldValues: { countsForAttendance: terminal.countsForAttendance },
        newValues: { terminalSn: terminal.terminalSn, countsForAttendance: data.countsForAttendance },
      });
      return { ok: true };
    });
  },

  async listRuns(actor, input = {}) {
    await requireCampusWide(actor, VIEW);
    const { page, pageSize } = runsPageSchema.parse(input);
    const [items, total] = await Promise.all([repository.listRuns(actor.activeCampusId, { limit: pageSize, offset: (page - 1) * pageSize }), repository.countRuns(actor.activeCampusId)]);
    return { items, total, page, pageSize };
  },
};
