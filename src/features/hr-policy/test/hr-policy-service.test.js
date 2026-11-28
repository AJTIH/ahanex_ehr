import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/employee/repositories/jobRunRepository", () => ({ latestRun: vi.fn() }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));

const settings = await import("@/features/auth/repositories/appSettingsRepository");
const jobRuns = await import("@/features/employee/repositories/jobRunRepository");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { hrPolicyService } = await import("@/features/hr-policy/services/hrPolicyService");

const STORED = { "hr.reengage_max_gap_days": "30", "hr.probation_days": "180", "hr.probation_extension_max_days": "60", "hr.probation_total_max_days": "240", "hr.renewal_review_days": "60" };
const editor = makeActor({ permissions: ["HR.POLICY.ACCESS", "HR.POLICY.VIEW", "HR.POLICY.EDIT"] });
const input = { leaveMaxConsecutiveRuleEnabled: true, leaveDirectorRuleEnabled: true, leaveWindowRuleEnabled: true, regularizeMonthMax: 1, reengageMaxGapDays: 30, probationDays: 180, probationExtensionMaxDays: 60, probationTotalMaxDays: 240, renewalReviewDays: 60, autoRenewEnabled: false, probationAutoConfirmEnabled: false, probationAutoConfirmDays: 7, autoCloseTraineeEnabled: false, workerTime: "00:30", graceMonthMinutes: 90, graceDayMaxMinutes: 30, oneHourPerYear: 6, oneHourPerMonth: 1, regularizeLevel1Max: 3, regularizeLevel2Max: 6, attendanceLockDay: 1, attendanceLockTime: "18:00", leaveMaxConsecutiveDays: 5, leaveDirectorAboveDays: 4, leaveWindowDays: 30, leaveWindowMaxDays: 4, compOffWithinDays: 60, hodApprovalDays: 3, joiningBackdateMaxDays: 30, joiningFutureMaxDays: 30 };

beforeEach(() => {
  vi.clearAllMocks();
  hrPolicyService.invalidateCache();
  settings.getSetting.mockImplementation(async (key) => STORED[key] ?? null);
  settings.upsertSetting.mockResolvedValue(undefined);
  jobRuns.latestRun.mockResolvedValue(null);
});

authorizationCases({ name: "hrPolicyService.get", right: "HR.POLICY.VIEW", call: (a) => hrPolicyService.get(a), untouched: () => expect(settings.getSetting).not.toHaveBeenCalled() });
authorizationCases({ name: "hrPolicyService.getWorkerStatus", right: "HR.POLICY.VIEW", call: (a) => hrPolicyService.getWorkerStatus(a), untouched: () => expect(jobRuns.latestRun).not.toHaveBeenCalled() });
authorizationCases({ name: "hrPolicyService.save", right: "HR.POLICY.EDIT", call: (a) => hrPolicyService.save(a, { ...input, probationDays: 170 }), untouched: () => expect(settings.upsertSetting).not.toHaveBeenCalled() });

describe("hrPolicyService.getPolicy", () => {
  it("returns the stored numbers", async () => {
    await expect(hrPolicyService.getPolicy()).resolves.toEqual(input);
  });

  it("falls back to the policy default for a missing, garbage or out-of-range value", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ "hr.reengage_max_gap_days": "abc", "hr.probation_days": "5", "hr.probation_extension_max_days": null, "hr.probation_total_max_days": "240.5" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toEqual(input);
  });

  it("returns every switch off and the defaults for a database without the automation keys", async () => {
    const policy = await hrPolicyService.getPolicy();
    expect(policy).toMatchObject({ autoRenewEnabled: false, probationAutoConfirmEnabled: false, autoCloseTraineeEnabled: false, probationAutoConfirmDays: 7, workerTime: "00:30" });
  });

  it("reads the stored switches, days and time, and ignores invalid ones", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.auto_renew_enabled": "1", "hr.probation_auto_confirm_enabled": "yes", "hr.auto_close_trainee_enabled": "1", "hr.probation_auto_confirm_days": "14", "hr.worker_time": "02:15" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ autoRenewEnabled: true, probationAutoConfirmEnabled: false, autoCloseTraineeEnabled: true, probationAutoConfirmDays: 14, workerTime: "02:15" });
    hrPolicyService.invalidateCache();
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.probation_auto_confirm_days": "61", "hr.worker_time": "24:00" })[key] ?? null);
    await expect(hrPolicyService.get(editor)).resolves.toMatchObject({ probationAutoConfirmDays: 7, workerTime: "00:30" });
  });

  it("caches for five seconds and picks up a change after that", async () => {
    vi.useFakeTimers();
    try {
      await hrPolicyService.getPolicy();
      settings.getSetting.mockImplementation(async (key) => (key === "hr.reengage_max_gap_days" ? "15" : (STORED[key] ?? null)));
      expect((await hrPolicyService.getPolicy()).reengageMaxGapDays).toBe(30);
      vi.advanceTimersByTime(5001);
      expect((await hrPolicyService.getPolicy()).reengageMaxGapDays).toBe(15);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("hrPolicyService.save", () => {
  it("writes only the changed keys and one audit event in one transaction", async () => {
    await expect(hrPolicyService.save(editor, { ...input, reengageMaxGapDays: 15 })).resolves.toEqual({ changed: true, fields: ["reengageMaxGapDays"] });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(settings.upsertSetting).toHaveBeenCalledTimes(1);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.reengage_max_gap_days", value: 15, updatedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SETTINGS_UPDATED", oldValues: { reengageMaxGapDays: 30 }, newValues: { reengageMaxGapDays: 15 } }), TX);
  });

  it("stores a switch as 1 or 0 and the time as text, in one audit event", async () => {
    await expect(hrPolicyService.save(editor, { ...input, autoRenewEnabled: true, workerTime: "01:45" })).resolves.toEqual({ changed: true, fields: ["autoRenewEnabled", "workerTime"] });
    expect(settings.upsertSetting).toHaveBeenCalledTimes(2);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.auto_renew_enabled", value: "1", updatedBy: 10 }, TX);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.worker_time", value: "01:45", updatedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SETTINGS_UPDATED", oldValues: { autoRenewEnabled: false, workerTime: "00:30" }, newValues: { autoRenewEnabled: true, workerTime: "01:45" } }), TX);
  });

  it("reads the stored attendance and leave values, falling back to the default for an invalid one", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.grace_month_minutes": "120", "hr.attendance_lock_time": "20:15", "hr.attendance_lock_day": "29", "hr.comp_off_within_days": "abc", "hr.hod_approval_days": "5" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ graceMonthMinutes: 120, attendanceLockTime: "20:15", attendanceLockDay: 1, compOffWithinDays: 60, hodApprovalDays: 5 });
    hrPolicyService.invalidateCache();
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.attendance_lock_time": "24:00" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ attendanceLockTime: "18:00" });
  });

  it("reads the leave day-limit switches: on without a stored value, off when stored 0", async () => {
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.leave_window_rule_enabled": "0" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ leaveMaxConsecutiveRuleEnabled: true, leaveDirectorRuleEnabled: true, leaveWindowRuleEnabled: false });
  });

  it("saves a switched-off leave rule under its own key as 0", async () => {
    await expect(hrPolicyService.save(editor, { ...input, leaveDirectorRuleEnabled: false })).resolves.toEqual({ changed: true, fields: ["leaveDirectorRuleEnabled"] });
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.leave_director_rule_enabled", value: "0", updatedBy: 10 }, TX);
  });

  it("saves only the changed attendance and leave keys, in one audit event", async () => {
    await expect(hrPolicyService.save(editor, { ...input, graceMonthMinutes: 120, attendanceLockTime: "19:30", hodApprovalDays: 5 })).resolves.toEqual({ changed: true, fields: ["graceMonthMinutes", "attendanceLockTime", "hodApprovalDays"] });
    expect(settings.upsertSetting).toHaveBeenCalledTimes(3);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.grace_month_minutes", value: 120, updatedBy: 10 }, TX);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.attendance_lock_time", value: "19:30", updatedBy: 10 }, TX);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.hod_approval_days", value: 5, updatedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "SETTINGS_UPDATED", oldValues: { graceMonthMinutes: 90, attendanceLockTime: "18:00", hodApprovalDays: 3 }, newValues: { graceMonthMinutes: 120, attendanceLockTime: "19:30", hodApprovalDays: 5 } }), TX);
  });

  it("refuses an out-of-order pair before writing anything", async () => {
    await expect(hrPolicyService.save(editor, { ...input, regularizeLevel1Max: 6, regularizeLevel2Max: 6 })).rejects.toBeTruthy();
    expect(settings.upsertSetting).not.toHaveBeenCalled();
  });

  it("does nothing, and writes no audit event, when nothing changed", async () => {
    await expect(hrPolicyService.save(editor, input)).resolves.toEqual({ changed: false });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("makes a saved change visible straight away", async () => {
    await hrPolicyService.getPolicy(); // warms the cache with 30
    await hrPolicyService.save(editor, { ...input, reengageMaxGapDays: 15 }); // the stored value was 30, so this changes it
    settings.getSetting.mockImplementation(async (key) => (key === "hr.reengage_max_gap_days" ? "15" : (STORED[key] ?? null)));
    expect((await hrPolicyService.getPolicy()).reengageMaxGapDays).toBe(15); // not the cached 30: save cleared the cache
  });

  it("refuses an invalid input before writing anything", async () => {
    await expect(hrPolicyService.save(editor, { ...input, probationDays: 10 })).rejects.toBeTruthy();
    expect(settings.upsertSetting).not.toHaveBeenCalled();
  });
});

describe("hrPolicyService.getWorkerStatus", () => {
  const NOW = new Date("2026-11-22T06:00:00.000Z");
  const beat = (msAgo) => settings.getSetting.mockImplementation(async (key) => (key === "hr_worker_heartbeat_at" ? new Date(NOW.getTime() - msAgo).toISOString() : (STORED[key] ?? null)));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("is running when the heartbeat is under 3 minutes old", async () => {
    beat(179_000);
    await expect(hrPolicyService.getWorkerStatus(editor)).resolves.toEqual({ state: "running", lastSeenAt: new Date(NOW.getTime() - 179_000).toISOString(), lastRun: null });
  });

  it("is stale at 3 minutes and older", async () => {
    beat(180_000);
    expect((await hrPolicyService.getWorkerStatus(editor)).state).toBe("stale");
    beat(3_600_000);
    expect((await hrPolicyService.getWorkerStatus(editor)).state).toBe("stale");
  });

  it("is never when there is no heartbeat, or an unreadable one", async () => {
    await expect(hrPolicyService.getWorkerStatus(editor)).resolves.toEqual({ state: "never", lastSeenAt: null, lastRun: null });
    settings.getSetting.mockImplementation(async (key) => (key === "hr_worker_heartbeat_at" ? "garbage" : null));
    expect((await hrPolicyService.getWorkerStatus(editor)).state).toBe("never");
  });

  it("passes the last run of the daily job through", async () => {
    const run = { runDate: "2026-11-22", status: "OK", finishedAt: "2026-11-21T19:01:00.000Z", summary: { renewalsDone: 2, renewalsFailed: 0, renewalsCancelled: 1, confirmed: 3, closed: 4, skippedNoEnd: 5 } };
    jobRuns.latestRun.mockResolvedValue(run);
    beat(1000);
    const status = await hrPolicyService.getWorkerStatus(editor);
    expect(jobRuns.latestRun).toHaveBeenCalledWith("hr-daily");
    expect(status.lastRun).toEqual(run);
  });
});

describe("hr.regularize_month_max", () => {
  it("reads 1 when it is not stored, and the stored number otherwise", async () => {
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ regularizeMonthMax: 1 });
    hrPolicyService.invalidateCache();
    settings.getSetting.mockImplementation(async (key) => ({ ...STORED, "hr.regularize_month_max": "3" })[key] ?? null);
    await expect(hrPolicyService.getPolicy()).resolves.toMatchObject({ regularizeMonthMax: 3 });
  });

  it("saves a changed number under its own key and leaves it alone when it is not in the input", async () => {
    await expect(hrPolicyService.save(editor, { ...input, regularizeMonthMax: 2 })).resolves.toEqual({ changed: true, fields: ["regularizeMonthMax"] });
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.regularize_month_max", value: 2, updatedBy: 10 }, TX);
    vi.clearAllMocks();
    settings.getSetting.mockImplementation(async (key) => STORED[key] ?? null);
    await expect(hrPolicyService.save(editor, { ...input, probationDays: 170 })).resolves.toMatchObject({ changed: true });
    expect(settings.upsertSetting).not.toHaveBeenCalledWith(expect.objectContaining({ key: "hr.regularize_month_max" }), expect.anything());
  });
});
