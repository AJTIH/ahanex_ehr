import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as settingRepository from "@/features/consultation-setting/repositories/settingRepository";
import { cellProblem, sessionCodeFor } from "@/features/consultation-setting/rules/schedule-rules";
import { scheduleSchema, sessionSchema, settingsSchema } from "@/features/consultation-setting/validations/setting-validation";

// The one owner of the consultation sessions, the doctors' weekly schedules and the consultation settings. Order inside every write:
// permission -> validate -> business rules -> one transaction (write + audit). Audit rows name ids and changed FIELD NAMES or counts only.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const sessionNotFound = () => new AppError("Session not found.", { code: "SESSION_NOT_FOUND", status: 404 });
const doctorNotFound = () => new AppError("Doctor not found.", { code: "DOCTOR_NOT_FOUND", status: 404 });

async function loadSession(actor, id) {
  const session = await settingRepository.getSession(id);
  if (!session || session.campusId !== Number(actor.activeCampusId)) throw sessionNotFound();
  return session;
}

async function loadDoctor(actor, id) {
  const doctor = await doctorRepository.getDoctor(id);
  if (!doctor || doctor.campusId !== Number(actor.activeCampusId)) throw doctorNotFound();
  return doctor;
}

export const settingService = {
  // ---- sessions ----
  async listSessions(actor) {
    await requirePermission(actor, "CLINIC.CONSULT.VIEW");
    return settingRepository.listSessions(actor.activeCampusId);
  },

  async addSession(actor, input) {
    await requirePermission(actor, "CLINIC.CONSULT.EDIT");
    const data = sessionSchema.parse(input);
    if (await settingRepository.findSessionByName(actor.activeCampusId, data.name)) throw errors.conflict("A session with this name already exists.");
    const existing = await settingRepository.listSessions(actor.activeCampusId);
    const code = sessionCodeFor(data.name, existing.map((s) => s.code));
    try {
      return await withTransaction(async (conn) => {
        const id = await settingRepository.insertSession({ ...data, code, startTime: `${data.startTime}:00`, endTime: `${data.endTime}:00`, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CONSULT_SESSION_ADDED", entityType: "consultation_sessions", entityId: id, summary: `Consultation session ${code} added` });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A session with this name already exists.");
      throw error;
    }
  },

  async updateSession(actor, id, input) {
    await requirePermission(actor, "CLINIC.CONSULT.EDIT");
    const data = sessionSchema.parse(input);
    const before = await loadSession(actor, id);
    const sameName = await settingRepository.findSessionByName(actor.activeCampusId, data.name);
    if (sameName && sameName !== before.id) throw errors.conflict("A session with this name already exists.");

    const next = { name: data.name, startTime: `${data.startTime}:00`, endTime: `${data.endTime}:00`, isActive: data.isActive };
    const changed = Object.keys(next).filter((key) => before[key] !== next[key]);
    if (changed.length === 0) return { id: before.id };
    try {
      await withTransaction(async (conn) => {
        await settingRepository.updateSession(before.id, { ...next, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: before.isActive && !data.isActive ? "CONSULT_SESSION_DEACTIVATED" : "CONSULT_SESSION_UPDATED",
          entityType: "consultation_sessions",
          entityId: before.id,
          summary: `Consultation session ${before.code} ${before.isActive && !data.isActive ? "deactivated" : "updated"}`,
          newValues: { changedFields: changed.join(",") },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A session with this name already exists.");
      throw error;
    }
    return { id: before.id };
  },

  // ---- a doctor's weekly schedule ----
  // The doctor's days: one entry per weekday and session that has a row (inactive rows come back as OFF).
  async getSchedule(actor, doctorId) {
    await requirePermission(actor, "CLINIC.CONSULT.VIEW");
    const doctor = await loadDoctor(actor, doctorId);
    const rows = await settingRepository.listSchedules(doctor.id);
    return {
      doctor: { id: doctor.id, fullName: doctor.fullName },
      cells: rows.map((r) => ({
        weekday: r.weekday,
        sessionId: r.sessionId,
        mode: r.isActive ? r.mode : "OFF",
        value: r.isActive ? (r.mode === "TOKEN" ? r.maxTokens : r.slotMinutes) : null,
      })),
    };
  },

  // Saves the whole week for one doctor in one go. Days set to OFF keep their row but stop being offered; a day that is not in the
  // list is left as it is.
  async saveSchedule(actor, input) {
    await requirePermission(actor, "CLINIC.CONSULT.EDIT");
    const data = scheduleSchema.parse(input);
    const doctor = await loadDoctor(actor, data.doctorId);
    if (!doctor.isActive) throw errors.validation("This doctor is not in use.");

    const sessions = new Map((await settingRepository.listSessions(actor.activeCampusId)).map((s) => [s.id, s]));
    const seen = new Set();
    for (const cell of data.cells) {
      const session = sessions.get(cell.sessionId);
      if (!session || (!session.isActive && cell.mode !== "OFF")) throw errors.validation("Choose a session that is in use.");
      const key = `${cell.weekday}|${cell.sessionId}`;
      if (seen.has(key)) throw errors.validation("A day and session appears twice.");
      seen.add(key);
      const problem = cellProblem(cell, session);
      if (problem) throw errors.validation(problem);
    }

    const existing = new Map((await settingRepository.listSchedules(doctor.id)).map((r) => [`${r.weekday}|${r.sessionId}`, r]));
    let changedCells = 0;
    await withTransaction(async (conn) => {
      for (const cell of data.cells) {
        const row = existing.get(`${cell.weekday}|${cell.sessionId}`);
        if (cell.mode === "OFF") {
          if (row?.isActive) {
            await settingRepository.deactivateSchedule(row.id, actor.id, conn);
            changedCells += 1;
          }
          continue;
        }
        const maxTokens = cell.mode === "TOKEN" ? cell.value : null;
        const slotMinutes = cell.mode === "SLOT" ? cell.value : null;
        const same = row && row.isActive && row.mode === cell.mode && row.maxTokens === maxTokens && row.slotMinutes === slotMinutes;
        if (same) continue;
        await settingRepository.upsertSchedule({ doctorId: doctor.id, weekday: cell.weekday, sessionId: cell.sessionId, mode: cell.mode, maxTokens, slotMinutes, isActive: true, userId: actor.id }, conn);
        changedCells += 1;
      }
      if (changedCells > 0) {
        await audit(actor, conn, {
          eventType: "DOCTOR_SCHEDULE_CHANGED",
          entityType: "doctors",
          entityId: doctor.id,
          summary: `Schedule of doctor ${doctor.id} changed`,
          newValues: { changedDays: changedCells },
        });
      }
    });
    return { changed: changedCells };
  },

  // The active doctors for the schedule picker, each marked with whether a schedule has been set yet.
  async doctorChoices(actor) {
    await requirePermission(actor, "CLINIC.CONSULT.VIEW");
    const [doctors, scheduled] = await Promise.all([
      doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }),
      settingRepository.listDoctorsWithSchedule(actor.activeCampusId),
    ]);
    const has = new Set(scheduled);
    return doctors.map((d) => ({ id: d.id, name: d.fullName, hasSchedule: has.has(d.id) }));
  },

  // ---- general settings ----
  async getSettings(actor) {
    await requirePermission(actor, "CLINIC.CONSULT.VIEW");
    return settingRepository.getSettings(actor.activeCampusId);
  },

  async updateSettings(actor, input) {
    await requirePermission(actor, "CLINIC.CONSULT.EDIT");
    const data = settingsSchema.parse(input);
    const before = await settingRepository.getSettings(actor.activeCampusId);
    const changed = Object.keys(data).filter((key) => before[key] !== data[key]);
    if (changed.length === 0) return;
    await withTransaction(async (conn) => {
      await settingRepository.upsertSettings({ campusId: actor.activeCampusId, ...data, userId: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "CONSULT_SETTINGS_CHANGED",
        entityType: "consultation_settings",
        entityId: null,
        summary: "Consultation settings changed",
        oldValues: Object.fromEntries(changed.map((k) => [k, before[k]])),
        newValues: Object.fromEntries(changed.map((k) => [k, data[k]])),
      });
    });
  },
};
