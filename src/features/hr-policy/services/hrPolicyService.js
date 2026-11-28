import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { errors } from "@/lib/errors";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { auditService } from "@/services/auditService";
import * as appSettingsRepository from "@/features/auth/repositories/appSettingsRepository";
import * as jobRunRepository from "@/features/employee/repositories/jobRunRepository";
import { POLICY_DEFAULTS, POLICY_RANGES, TIME_SETTINGS, WORKER_TIME_PATTERN, hrPolicySchema } from "@/features/hr-policy/validations/hr-policy-validation";

// Stored form of a value: switches as "1"/"0", numbers and the worker time as they are.
const toStored = (name, value) => (SWITCHES.has(name) ? (value ? "1" : "0") : value);

// HR policy numbers and automatic-action switches (table app_settings, keys hr.*). Read WITHOUT an actor by the employment service inside its own
// transaction; changed only through save(). Same 5-second cache as appSettingsService (one application process).
const KEYS = {
  reengageMaxGapDays: "hr.reengage_max_gap_days",
  probationDays: "hr.probation_days",
  probationExtensionMaxDays: "hr.probation_extension_max_days",
  probationTotalMaxDays: "hr.probation_total_max_days",
  renewalReviewDays: "hr.renewal_review_days",
  autoRenewEnabled: "hr.auto_renew_enabled",
  probationAutoConfirmEnabled: "hr.probation_auto_confirm_enabled",
  probationAutoConfirmDays: "hr.probation_auto_confirm_days",
  autoCloseTraineeEnabled: "hr.auto_close_trainee_enabled",
  workerTime: "hr.worker_time",
  graceMonthMinutes: "hr.grace_month_minutes",
  graceDayMaxMinutes: "hr.grace_day_max_minutes",
  oneHourPerYear: "hr.one_hour_per_year",
  oneHourPerMonth: "hr.one_hour_per_month",
  regularizeLevel1Max: "hr.regularize_level1_max",
  regularizeLevel2Max: "hr.regularize_level2_max",
  regularizeMonthMax: "hr.regularize_month_max",
  attendanceLockDay: "hr.attendance_lock_day",
  attendanceLockTime: "hr.attendance_lock_time",
  leaveMaxConsecutiveRuleEnabled: "hr.leave_max_consecutive_rule_enabled",
  leaveDirectorRuleEnabled: "hr.leave_director_rule_enabled",
  leaveWindowRuleEnabled: "hr.leave_window_rule_enabled",
  leaveMaxConsecutiveDays: "hr.leave_max_consecutive_days",
  leaveDirectorAboveDays: "hr.leave_director_above_days",
  leaveWindowDays: "hr.leave_window_days",
  leaveWindowMaxDays: "hr.leave_window_max_days",
  compOffWithinDays: "hr.comp_off_within_days",
  hodApprovalDays: "hr.hod_approval_days",
  joiningBackdateMaxDays: "hr.joining_backdate_max_days",
  joiningFutureMaxDays: "hr.joining_future_max_days",
};
// ON/OFF switches stored as "1" / "0". A missing or invalid value falls back to the switch's own default (the automatic actions start off, the leave day-limit rules start on).
const SWITCHES = new Set(["autoRenewEnabled", "probationAutoConfirmEnabled", "autoCloseTraineeEnabled", "leaveMaxConsecutiveRuleEnabled", "leaveDirectorRuleEnabled", "leaveWindowRuleEnabled"]);
const CACHE_MS = 5000;
const HEARTBEAT_KEY = "hr_worker_heartbeat_at"; // written every minute by worker/hr-worker.js
const WORKER_ALIVE_MS = 3 * 60 * 1000;
const shared = (globalThis.__chamsHrPolicy ??= { at: 0, value: null });

// A missing, non-numeric or out-of-range stored value falls back to the policy default.
function parse(raw, name) {
  if (SWITCHES.has(name)) return raw === "1" ? true : raw === "0" ? false : POLICY_DEFAULTS[name];
  if (TIME_SETTINGS.has(name)) return typeof raw === "string" && WORKER_TIME_PATTERN.test(raw) ? raw : POLICY_DEFAULTS[name];
  const number = Number(raw);
  const { min, max } = POLICY_RANGES[name];
  return raw !== null && raw !== undefined && raw !== "" && Number.isInteger(number) && number >= min && number <= max ? number : POLICY_DEFAULTS[name];
}

async function load() {
  const entries = await Promise.all(Object.entries(KEYS).map(async ([name, key]) => [name, parse(await appSettingsRepository.getSetting(key), name)]));
  return Object.fromEntries(entries);
}

// The settings apply to everyone, so the right must be held for the whole campus, never for part of it.
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

export const hrPolicyService = {
  invalidateCache() {
    shared.at = 0;
    shared.value = null;
  },

  async getPolicy() {
    if (shared.value && Date.now() - shared.at < CACHE_MS) return shared.value;
    shared.value = await load();
    shared.at = Date.now();
    return shared.value;
  },

  async get(actor) {
    await requireCampusWide(actor, "HR.POLICY.VIEW");
    return load(); // never the cache: the form must show what is stored
  },

  // For the policy page: is the HR worker alive (heartbeat under 3 minutes old), and what did its last daily run do.
  async getWorkerStatus(actor) {
    await requireCampusWide(actor, "HR.POLICY.VIEW");
    const [raw, lastRun] = await Promise.all([appSettingsRepository.getSetting(HEARTBEAT_KEY), jobRunRepository.latestRun("hr-daily")]);
    const seen = raw ? new Date(raw) : null;
    const valid = seen !== null && !Number.isNaN(seen.getTime());
    const state = !valid ? "never" : Date.now() - seen.getTime() < WORKER_ALIVE_MS ? "running" : "stale";
    return { state, lastSeenAt: valid ? seen.toISOString() : null, lastRun };
  },

  async save(actor, input) {
    const data = hrPolicySchema.parse(input);
    await requireCampusWide(actor, "HR.POLICY.EDIT");
    const old = await load();
    const changed = Object.keys(KEYS).filter((name) => old[name] !== data[name]);
    if (!changed.length) return { changed: false };
    const { ip } = await getRequestContext();
    await withTransaction(async (conn) => {
      for (const name of changed) await appSettingsRepository.upsertSetting({ key: KEYS[name], value: toStored(name, data[name]), updatedBy: actor.id }, conn);
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          ipAddress: ip,
          entityType: "app_settings",
          eventType: "SETTINGS_UPDATED",
          summary: `HR policy settings changed: ${changed.join(", ")}`.slice(0, 255),
          oldValues: Object.fromEntries(changed.map((name) => [name, old[name]])),
          newValues: Object.fromEntries(changed.map((name) => [name, data[name]])),
        },
        conn,
      );
    });
    this.invalidateCache();
    return { changed: true, fields: changed };
  },
};
