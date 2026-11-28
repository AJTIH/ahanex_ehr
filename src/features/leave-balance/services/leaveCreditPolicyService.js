import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { auditService } from "@/services/auditService";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import * as ledgerRepository from "@/features/leave-balance/repositories/leaveLedgerRepository";
import { POLICY_DEFAULTS, POLICY_KEYS } from "@/features/leave-balance/constants/leave-balance-constants";
import { leaveCreditPolicySchema } from "@/features/leave-balance/validations/leave-credit-policy-validation";

// The leave credit policy (table app_settings, keys hr.leave_*, seeded by migration 0073). Read WITHOUT an actor by the posting
// service; changed only through save(). Stored as text exactly as it is shown ("2027-01-01", "12-31", "RESTART").

const NAMES = Object.keys(POLICY_KEYS);

// The settings the scheduled credit keys depend on (the cycle layout and the first credit date). Once the campus has posted a
// credit, lapse or carry-forward, changing one would give already-posted months new keys and credit them a second time, so they
// are locked. The accrual start date and the category-change balance choice (S3) stay editable.
export const LOCKED_ONCE_POSTED = ["commonYearEnd", "categoryChangeYear", "firstCredit"];
export const POLICY_LOCKED_MESSAGE = "These settings are locked because leave credits have already been posted. Changing them now would credit the same months twice.";

// A missing or invalid stored value falls back to the policy default, key by key.
function parse(raw, name) {
  const result = leaveCreditPolicySchema.shape[name].safeParse(raw);
  return result.success ? result.data : POLICY_DEFAULTS[name];
}

async function load(conn) {
  const entries = await Promise.all(NAMES.map(async (name) => [name, parse(await appSettingsRepository.getSetting(POLICY_KEYS[name], conn), name)]));
  return Object.fromEntries(entries);
}

// The settings apply to everyone, so the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

export const leaveCreditPolicyService = {
  async getPolicy() {
    return load();
  },

  async get(actor) {
    await requireCampusWide(actor, "HR.POLICY.VIEW");
    return load();
  },

  // Whether the locked settings (LOCKED_ONCE_POSTED) can still be changed: locked once the campus has posted credits.
  async getLockState(actor) {
    await requireCampusWide(actor, "HR.POLICY.VIEW");
    return { locked: await ledgerRepository.hasPostedCredits(actor.activeCampusId) };
  },

  async save(actor, input) {
    await requireCampusWide(actor, "HR.POLICY.EDIT");
    const data = leaveCreditPolicySchema.parse(input);
    const { ip } = await getRequestContext();
    return withTransaction(async (conn) => {
      const old = await load(conn);
      const changed = NAMES.filter((name) => old[name] !== data[name]);
      if (!changed.length) return old;
      const lockedChanges = changed.filter((name) => LOCKED_ONCE_POSTED.includes(name));
      if (lockedChanges.length && (await ledgerRepository.hasPostedCredits(actor.activeCampusId, conn))) {
        throw errors.validation(POLICY_LOCKED_MESSAGE, Object.fromEntries(lockedChanges.map((name) => [name, [POLICY_LOCKED_MESSAGE]])));
      }
      for (const name of changed) await appSettingsRepository.upsertSetting({ key: POLICY_KEYS[name], value: data[name], updatedBy: actor.id }, conn);
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          ipAddress: ip,
          entityType: "app_settings",
          eventType: "SETTINGS_UPDATED",
          summary: `Leave credit policy settings changed: ${changed.join(", ")}`.slice(0, 255),
          oldValues: Object.fromEntries(changed.map((name) => [name, old[name]])),
          newValues: Object.fromEntries(changed.map((name) => [name, data[name]])),
        },
        conn,
      );
      return data;
    });
  },
};
