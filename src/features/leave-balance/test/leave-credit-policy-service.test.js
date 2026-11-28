import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));
vi.mock("@/features/leave-balance/repositories/leaveLedgerRepository", () => ({ hasPostedCredits: vi.fn() }));

const settings = await import("@/features/auth/repositories/appSettingsRepository");
const ledger = await import("@/features/leave-balance/repositories/leaveLedgerRepository");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const { leaveCreditPolicyService } = await import("@/features/leave-balance/services/leaveCreditPolicyService");

// What the database holds in these tests: values different from the defaults, so a fallback is visible.
const STORED = {
  "hr.leave_accrual_start_date": "2027-04-01",
  "hr.leave_common_year_end": "03-31",
  "hr.leave_category_change_year": "CONTINUE",
  "hr.leave_category_change_balance": "CARRY_ALL",
  "hr.leave_first_credit": "AFTER_FIRST_MONTH",
};
const POLICY = { accrualStartDate: "2027-04-01", commonYearEnd: "03-31", categoryChangeYear: "CONTINUE", categoryChangeBalance: "CARRY_ALL", firstCredit: "AFTER_FIRST_MONTH" };
const DEFAULTS = { accrualStartDate: "2027-01-01", commonYearEnd: "12-31", categoryChangeYear: "RESTART", categoryChangeBalance: "HR_DECIDES", firstCredit: "JOINING_DAY" };
const editor = makeActor({ permissions: ["HR.POLICY.ACCESS", "HR.POLICY.VIEW", "HR.POLICY.EDIT"] });

const store = (rows) => settings.getSetting.mockImplementation(async (key) => rows[key] ?? null);

beforeEach(() => {
  vi.clearAllMocks();
  store(STORED);
  settings.upsertSetting.mockResolvedValue(undefined);
  ledger.hasPostedCredits.mockResolvedValue(false);
});

authorizationCases({
  name: "leaveCreditPolicyService.get",
  right: "HR.POLICY.VIEW",
  call: (a) => leaveCreditPolicyService.get(a),
  untouched: () => expect(settings.getSetting).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "leaveCreditPolicyService.save",
  right: "HR.POLICY.EDIT",
  call: (a) => leaveCreditPolicyService.save(a, { ...POLICY, commonYearEnd: "12-31" }),
  untouched: () => {
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
  },
});

describe("leaveCreditPolicyService.getPolicy", () => {
  it("returns the stored policy", async () => {
    await expect(leaveCreditPolicyService.getPolicy()).resolves.toEqual(POLICY);
  });

  it("reads the five keys seeded by migration 0073", async () => {
    await leaveCreditPolicyService.getPolicy();
    const keys = settings.getSetting.mock.calls.map((call) => call[0]).sort();
    expect(keys).toEqual(Object.keys(STORED).sort());
  });

  it("falls back to the defaults when nothing is stored", async () => {
    store({});
    await expect(leaveCreditPolicyService.getPolicy()).resolves.toEqual(DEFAULTS);
  });

  it("falls back to the default, key by key, for a garbage or impossible value", async () => {
    store({
      "hr.leave_accrual_start_date": "2027-02-30",
      "hr.leave_common_year_end": "13-01",
      "hr.leave_category_change_year": "SOMETIMES",
      "hr.leave_category_change_balance": "",
      "hr.leave_first_credit": "AFTER_FIRST_MONTH",
    });
    await expect(leaveCreditPolicyService.getPolicy()).resolves.toEqual({ ...DEFAULTS, firstCredit: "AFTER_FIRST_MONTH" });
  });

  it("falls back to the default for a date outside the allowed range and for 02-29", async () => {
    store({ ...STORED, "hr.leave_accrual_start_date": "1999-12-31", "hr.leave_common_year_end": "02-29" });
    await expect(leaveCreditPolicyService.getPolicy()).resolves.toEqual({ ...POLICY, accrualStartDate: "2027-01-01", commonYearEnd: "12-31" });
  });
});

authorizationCases({
  name: "leaveCreditPolicyService.getLockState",
  right: "HR.POLICY.VIEW",
  call: (a) => leaveCreditPolicyService.getLockState(a),
  untouched: () => expect(ledger.hasPostedCredits).not.toHaveBeenCalled(),
});

describe("leaveCreditPolicyService.getLockState", () => {
  it("is locked once the campus has posted credits, and unlocked before", async () => {
    const viewer = makeActor({ permissions: ["HR.POLICY.VIEW"] });
    await expect(leaveCreditPolicyService.getLockState(viewer)).resolves.toEqual({ locked: false });
    ledger.hasPostedCredits.mockResolvedValue(true);
    await expect(leaveCreditPolicyService.getLockState(viewer)).resolves.toEqual({ locked: true });
    expect(ledger.hasPostedCredits).toHaveBeenCalledWith(1);
  });

  it("refuses a user who holds the view right for only part of the campus", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.POLICY.VIEW": { organizationIds: [3] } } });
    await expect(leaveCreditPolicyService.getLockState(scoped)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(ledger.hasPostedCredits).not.toHaveBeenCalled();
  });
});

describe("leaveCreditPolicyService.save once credits are posted", () => {
  const LOCKED = "These settings are locked because leave credits have already been posted. Changing them now would credit the same months twice.";
  beforeEach(() => ledger.hasPostedCredits.mockResolvedValue(true));

  it.each([
    ["commonYearEnd", { commonYearEnd: "12-31" }],
    ["categoryChangeYear", { categoryChangeYear: "RESTART" }],
    ["firstCredit", { firstCredit: "JOINING_DAY" }],
  ])("refuses a change of %s with the plain-English lock message, writing nothing", async (name, patch) => {
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, ...patch })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      message: LOCKED,
      fieldErrors: { [name]: [LOCKED] },
    });
    expect(ledger.hasPostedCredits).toHaveBeenCalledWith(1, TX); // checked inside the save transaction
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses the whole save when a locked key changes together with an editable one", async () => {
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, accrualStartDate: "2027-07-01", firstCredit: "JOINING_DAY" })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: LOCKED });
    expect(settings.upsertSetting).not.toHaveBeenCalled();
  });

  it("still allows the accrual start date and the category-change balance (S3) to change", async () => {
    const next = { ...POLICY, accrualStartDate: "2027-07-01", categoryChangeBalance: "LAPSE_ALL" };
    await expect(leaveCreditPolicyService.save(editor, next)).resolves.toEqual(next);
    expect(settings.upsertSetting).toHaveBeenCalledTimes(2);
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it("accepts the unchanged locked values (what the locked form submits)", async () => {
    await expect(leaveCreditPolicyService.save(editor, POLICY)).resolves.toEqual(POLICY);
    expect(settings.upsertSetting).not.toHaveBeenCalled();
  });

  it("allows a locked key to change while nothing has been posted", async () => {
    ledger.hasPostedCredits.mockResolvedValue(false);
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, commonYearEnd: "12-31" })).resolves.toEqual({ ...POLICY, commonYearEnd: "12-31" });
    expect(settings.upsertSetting).toHaveBeenCalledTimes(1);
  });
});

describe("leaveCreditPolicyService.get", () => {
  it("returns what is stored for a user with the view right", async () => {
    await expect(leaveCreditPolicyService.get(makeActor({ permissions: ["HR.POLICY.VIEW"] }))).resolves.toEqual(POLICY);
  });
});

describe("leaveCreditPolicyService.save", () => {
  it("writes only the changed keys and one audit event, in one transaction", async () => {
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, commonYearEnd: "12-31" })).resolves.toEqual({ ...POLICY, commonYearEnd: "12-31" });
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(settings.upsertSetting).toHaveBeenCalledTimes(1);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.leave_common_year_end", value: "12-31", updatedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 10,
        campusId: 1,
        ipAddress: "10.0.0.2",
        entityType: "app_settings",
        eventType: "SETTINGS_UPDATED",
        oldValues: { commonYearEnd: "03-31" },
        newValues: { commonYearEnd: "12-31" },
      }),
      TX,
    );
  });

  it("names several changed keys in one audit event with their old and new values", async () => {
    const next = { ...POLICY, accrualStartDate: "2027-07-01", categoryChangeYear: "RESTART", firstCredit: "JOINING_DAY" };
    await expect(leaveCreditPolicyService.save(editor, next)).resolves.toEqual(next);
    expect(settings.upsertSetting).toHaveBeenCalledTimes(3);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.leave_accrual_start_date", value: "2027-07-01", updatedBy: 10 }, TX);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.leave_category_change_year", value: "RESTART", updatedBy: 10 }, TX);
    expect(settings.upsertSetting).toHaveBeenCalledWith({ key: "hr.leave_first_credit", value: "JOINING_DAY", updatedBy: 10 }, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const [event, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(event.oldValues).toEqual({ accrualStartDate: "2027-04-01", categoryChangeYear: "CONTINUE", firstCredit: "AFTER_FIRST_MONTH" });
    expect(event.newValues).toEqual({ accrualStartDate: "2027-07-01", categoryChangeYear: "RESTART", firstCredit: "JOINING_DAY" });
    expect(event.summary).toContain("accrualStartDate");
    expect(event.summary).toContain("categoryChangeYear");
    expect(event.summary).toContain("firstCredit");
  });

  it("reads the current values on the transaction connection", async () => {
    await leaveCreditPolicyService.save(editor, { ...POLICY, commonYearEnd: "12-31" });
    expect(settings.getSetting).toHaveBeenCalledTimes(5);
    for (const call of settings.getSetting.mock.calls) expect(call[1]).toBe(TX);
  });

  it("treats a stored garbage value as the default, so saving the default changes nothing", async () => {
    store({ ...STORED, "hr.leave_common_year_end": "13-01" }); // reads as the default 12-31
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, commonYearEnd: "12-31" })).resolves.toEqual({ ...POLICY, commonYearEnd: "12-31" });
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("does nothing, and writes no audit event, when nothing changed", async () => {
    await expect(leaveCreditPolicyService.save(editor, POLICY)).resolves.toEqual(POLICY);
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses an invalid input before writing anything", async () => {
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, commonYearEnd: "02-30" })).rejects.toBeTruthy();
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, accrualStartDate: "2027-02-30" })).rejects.toBeTruthy();
    await expect(leaveCreditPolicyService.save(editor, { ...POLICY, firstCredit: "NEVER" })).rejects.toBeTruthy();
    expect(withTransaction).not.toHaveBeenCalled();
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a user who holds the edit right for only part of the campus, before writing anything", async () => {
    const scoped = makeActor({ permissions: [], scoped: { "HR.POLICY.EDIT": { organizationIds: [3] } } });
    await expect(leaveCreditPolicyService.save(scoped, { ...POLICY, commonYearEnd: "12-31" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(settings.upsertSetting).not.toHaveBeenCalled();
  });
});
