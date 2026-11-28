import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as repo from "@/features/attendance/repositories/attendanceRuleRepository";
import { attendanceRuleSchema, rulesPageSchema, updateAttendanceRuleSchema } from "@/features/attendance/validations/attendance-rule-validation";

// The attendance rules master: the late-coming / early-going policy as data (one rule set per organization, plus one default for everyone).
// Campus-wide data: the right must be held for the whole campus. A change writes one audit row in the same transaction; a save carries the token of
// the row it loaded and a stale one is a conflict. The default rule (no organization) always exists and is active: it cannot get an organization,
// cannot be switched off, and there is never a second active default; an organization has at most one active rule.

const FIELDS = [
  "name",
  "organizationId",
  "lateGraceDayMinutes",
  "lateGraceMonthMinutes",
  "latePenalty",
  "earlyToleranceMinutes",
  "earlyPenalty",
  "missedPunchTreatment",
  "regularizeWithinDays",
  "doubleTapMinutes",
  "windowBeforeMinutes",
  "windowAfterMinutes",
  "isActive",
];

const notFound = () => new AppError("Attendance rule not found.", { code: "ATTENDANCE_RULE_NOT_FOUND", status: 404 });
const duplicateCode = () => errors.conflict("A rule with this code already exists.");
const scopeTaken = (organizationId) => errors.conflict(organizationId === null ? "An active default rule already exists." : "An active rule already exists for this organization.");
const stale = () => errors.conflict("This rule was changed by someone else. Reload and try again.");
const pick = (source) => Object.fromEntries(FIELDS.map((field) => [field, source[field]]));

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "attendance_rules", ...entry }, conn);
}

async function requireCampusWide(actor, permission) {
  if (!actor) throw errors.unauthenticated();
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

async function assertOrganization(actor, organizationId) {
  if (organizationId !== null && !(await repo.organizationInCampus(actor.activeCampusId, organizationId))) throw errors.validation("Choose an organization of this campus.");
}

// The engine's rules object for a rule set.
export const engineRules = (rule) => ({
  lateGraceDayMinutes: rule.lateGraceDayMinutes,
  lateGraceMonthMinutes: rule.lateGraceMonthMinutes,
  latePenalty: rule.latePenalty,
  earlyToleranceMinutes: rule.earlyToleranceMinutes,
  earlyPenalty: rule.earlyPenalty,
  missedPunchTreatment: rule.missedPunchTreatment,
  regularizeWithinDays: rule.regularizeWithinDays,
  doubleTapMinutes: rule.doubleTapMinutes,
  windowBeforeMinutes: rule.windowBeforeMinutes,
  windowAfterMinutes: rule.windowAfterMinutes,
});

export const attendanceRuleService = {
  async list(actor, input = {}) {
    await requireCampusWide(actor, "HR.ATTENDRULE.VIEW");
    const { page, pageSize } = rulesPageSchema.parse(input);
    const [items, total] = await Promise.all([repo.listRows(actor.activeCampusId, { limit: pageSize, offset: (page - 1) * pageSize }), repo.countRows(actor.activeCampusId)]);
    return { items, total, page, pageSize };
  },

  // The organizations a rule can be made for (names only).
  async listOrganizations(actor) {
    await requireCampusWide(actor, "HR.ATTENDRULE.VIEW");
    return repo.listOrganizations(actor.activeCampusId);
  },

  async get(actor, id) {
    await requireCampusWide(actor, "HR.ATTENDRULE.VIEW");
    const rule = await repo.getRow(id);
    if (!rule || rule.campusId !== Number(actor.activeCampusId)) throw notFound();
    return rule;
  },

  async create(actor, input) {
    await requireCampusWide(actor, "HR.ATTENDRULE.ADD");
    const data = attendanceRuleSchema.parse(input);
    await assertOrganization(actor, data.organizationId);
    if (await repo.findByCode(actor.activeCampusId, data.code)) throw duplicateCode();
    if (data.isActive && (await repo.findActiveForScope(actor.activeCampusId, data.organizationId))) throw scopeTaken(data.organizationId);
    try {
      return await withTransaction(async (conn) => {
        const id = await repo.insertRow({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "ATTENDANCE_RULE_CREATED", entityId: id, summary: `Attendance rule ${data.code} created`, newValues: { code: data.code, ...pick(data) } });
        return { id, code: data.code, name: data.name };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A rule with this code, or an active rule for this organization, already exists.");
      throw error;
    }
  },

  // The row is locked FOR UPDATE and every check runs in the same transaction. The code never changes.
  async update(actor, id, input) {
    await requireCampusWide(actor, "HR.ATTENDRULE.EDIT");
    const data = updateAttendanceRuleSchema.parse(input);
    await assertOrganization(actor, data.organizationId);
    try {
      return await withTransaction(async (conn) => {
        const row = await repo.getRowForUpdate(id, conn);
        if (!row || row.campusId !== Number(actor.activeCampusId)) throw notFound();
        if (row.updatedToken !== data.expectedUpdatedAt) throw stale();
        if (row.organizationId === null) {
          if (data.organizationId !== null) throw errors.validation("The default rule applies to every organization and cannot be given one.");
          if (!data.isActive) throw errors.validation("The default rule cannot be switched off.");
        }
        if (data.isActive && (await repo.findActiveForScope(actor.activeCampusId, data.organizationId, row.id, conn))) throw scopeTaken(data.organizationId);
        const changed = FIELDS.filter((field) => row[field] !== data[field]);
        if (changed.length === 0) return { id: row.id, changed: false };
        await repo.updateRow(row.id, data, actor.id, conn);
        await audit(actor, conn, {
          eventType: "ATTENDANCE_RULE_UPDATED",
          entityId: row.id,
          summary: row.isActive && !data.isActive ? `Attendance rule ${row.code} switched off` : `Attendance rule ${row.code} updated`,
          oldValues: Object.fromEntries(changed.map((field) => [field, row[field]])),
          newValues: Object.fromEntries(changed.map((field) => [field, data[field]])),
        });
        return { id: row.id, changed: true };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("An active rule already exists for this organization.");
      throw error;
    }
  },

  // For the attendance screens (the caller authorized its own user): the rules that apply to an organization - its own active rule, else the active default.
  async resolveForOrganization(campusId, organizationId) {
    const own = organizationId === null || organizationId === undefined ? null : await repo.findActiveForScope(campusId, Number(organizationId));
    const rule = own ?? (await repo.findActiveForScope(campusId, null));
    if (!rule) throw new Error("There is no active default attendance rule.");
    return { ...engineRules(rule), ruleId: rule.id, ruleCode: rule.code };
  },
};
