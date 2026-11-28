import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { auditService } from "@/services/auditService";
import * as completionFieldRepository from "@/features/profile/completion/repositories/completionFieldRepository";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import { dueDaysSchema, setLevelSchema } from "@/features/profile/completion/validations/completion-validation";

const DUE_KEYS = { 1: "hr.verify_level1_due_days", 2: "hr.verify_level2_due_days" };
const DUE_DEFAULTS = { 1: 7, 2: 30 };
const FROM_KEY = "hr.verify_from_date";

const shape = (row) => ({ id: Number(row.id), fieldCode: row.field_code, label: row.label, section: row.section, doctorOnly: Boolean(Number(row.doctor_only)), counts: Boolean(Number(row.counts)), level: Number(row.level_no ?? 0) });

// The checklist applies to everyone on the campus, so the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

export const completionFieldService = {
  async list(actor) {
    await requireCampusWide(actor, "HR.COMPLETION.VIEW");
    return (await completionFieldRepository.listByCampus(actor.activeCampusId)).map(shape);
  },

  // The fields a verification level needs, without a right check (the verification service has already authorized the viewer).
  // Level 1 = the Level 1 fields; Level 2 = the Level 1 and Level 2 fields. No level = every required field (the dashboard).
  async countedForCampus(campusId, level = null) {
    const fields = (await completionFieldRepository.listByCampus(campusId)).map(shape);
    if (level === null) return fields.filter((field) => field.counts);
    return fields.filter((field) => field.level >= 1 && field.level <= level);
  },

  // Days after the joining date by which each level should be verified. A missing or bad stored value falls back to the default.
  async dueDays() {
    const read = async (level) => {
      const value = Number.parseInt(await appSettingsRepository.getSetting(DUE_KEYS[level]), 10);
      return Number.isInteger(value) && value >= 1 && value <= 365 ? value : DUE_DEFAULTS[level];
    };
    const level1 = await read(1);
    const level2 = await read(2);
    // Due dates apply only to people who joined on or after fromDate; no stored date = everyone.
    const stored = await appSettingsRepository.getSetting(FROM_KEY);
    return { level1, level2, fromDate: /^\d{4}-\d{2}-\d{2}$/.test(stored ?? "") ? stored : null };
  },

  async getDueDays(actor) {
    await requireCampusWide(actor, "HR.COMPLETION.VIEW");
    return this.dueDays();
  },

  async setDueDays(actor, input) {
    const data = dueDaysSchema.parse(input);
    await requireCampusWide(actor, "HR.COMPLETION.EDIT");
    const before = await this.dueDays();
    if (before.level1 === data.level1 && before.level2 === data.level2 && before.fromDate === data.fromDate) return { changed: false };
    const { ip } = await getRequestContext();
    await withTransaction(async (conn) => {
      await appSettingsRepository.upsertSetting({ key: DUE_KEYS[1], value: data.level1, updatedBy: actor.id }, conn);
      await appSettingsRepository.upsertSetting({ key: DUE_KEYS[2], value: data.level2, updatedBy: actor.id }, conn);
      await appSettingsRepository.upsertSetting({ key: FROM_KEY, value: data.fromDate ?? "", updatedBy: actor.id }, conn);
      await auditService.record(
        { actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "app_settings", eventType: "SETTINGS_UPDATED", summary: "Profile verification due days changed", oldValues: before, newValues: data },
        conn,
      );
    });
    return { changed: true };
  },

  // Moves one field to a level (0 = not required). The audit row names the field and the new level.
  async setLevel(actor, input) {
    const data = setLevelSchema.parse(input);
    await requireCampusWide(actor, "HR.COMPLETION.EDIT");
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const row = await completionFieldRepository.getByCode(actor.activeCampusId, data.fieldCode, conn);
      if (!row) throw errors.notFound("That profile field does not exist.");
      const was = Number(row.level_no ?? 0);
      if (was === data.level) return { changed: false };
      await completionFieldRepository.setLevel(actor.activeCampusId, data.fieldCode, data.level, actor.id, conn);
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          ipAddress: ip,
          entityType: "profile_completion_fields",
          entityId: Number(row.id),
          eventType: "UPDATE",
          summary: `Profile completion: ${row.label} ${data.level === 0 ? "no longer required" : `is now Level ${data.level}`}`.slice(0, 255),
          oldValues: { level: was },
          newValues: { level: data.level },
        },
        conn,
      );
      return { changed: true };
    });
  },
};
