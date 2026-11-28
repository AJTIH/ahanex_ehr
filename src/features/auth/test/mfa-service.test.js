import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.1.1.1", userAgent: "vitest" })) }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(), clearRateLimit: vi.fn() }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/features/auth/repositories/mfaRepository", () => ({
  findMfa: vi.fn(),
  insertPendingMfa: vi.fn(),
  enableMfa: vi.fn(),
  advanceLastUsedStep: vi.fn(),
  replaceRecoveryCodes: vi.fn(),
  consumeRecoveryCode: vi.fn(),
  deleteMfa: vi.fn(),
}));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ markMfaVerified: vi.fn() }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const rateLimit = await import("@/lib/auth/rate-limit");
const mfaRepository = await import("@/features/auth/repositories/mfaRepository");
const sessionRepository = await import("@/features/auth/repositories/sessionRepository");
const { auditService } = await import("@/services/auditService");
const { encryptSecret, generateSecret, hashRecoveryCode, totpCode } = await import("@/lib/auth/totp");
const { mfaService } = await import("@/features/auth/services/mfaService");

const user = { id: 7, username: "jdoe", email: "j@x.org", sessionId: 99, activeCampusId: 1 };
const NOW = Date.UTC(2026, 9, 26, 12, 0, 0);
const STEP = Math.floor(NOW / 30000);

let secret;
let row;
beforeAll(() => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
});
beforeEach(() => {
  secret = generateSecret();
  row = { user_id: 7, secret_enc: encryptSecret(secret), enabled_at: null, last_used_step: null };
  mfaRepository.findMfa.mockResolvedValue(row);
});

const eventTypes = (spy) => spy.mock.calls.map(([entry]) => entry.eventType);

describe("mfaService.beginEnrolment", () => {
  it("creates a pending secret the first time and reuses it on refresh", async () => {
    mfaRepository.findMfa.mockResolvedValueOnce(null);
    const first = await mfaService.beginEnrolment(user);
    expect(mfaRepository.insertPendingMfa).toHaveBeenCalledWith(7, expect.any(Buffer));
    expect(first.uri).toMatch(/^otpauth:\/\/totp\/Ahanex:j%40x\.org\?secret=[A-Z2-7]+/);

    mfaRepository.insertPendingMfa.mockClear();
    const again = await mfaService.beginEnrolment(user);
    expect(again.secret).toBe(secret);
    expect(mfaRepository.insertPendingMfa).not.toHaveBeenCalled();
  });

  it("refuses when two-factor is already on", async () => {
    mfaRepository.findMfa.mockResolvedValue({ ...row, enabled_at: new Date() });
    await expect(mfaService.beginEnrolment(user)).rejects.toMatchObject({ code: "MFA_ALREADY_ENABLED" });
  });
});

describe("mfaService.confirmEnrolment", () => {
  it("turns two-factor on with the first valid code and hands out eight recovery codes once", async () => {
    const { recoveryCodes } = await mfaService.confirmEnrolment(user, { code: totpCode(secret, NOW) }, NOW);
    expect(recoveryCodes).toHaveLength(8);
    expect(mfaRepository.enableMfa).toHaveBeenCalledWith(7, STEP, TX);
    expect(mfaRepository.replaceRecoveryCodes).toHaveBeenCalledWith(7, recoveryCodes.map(hashRecoveryCode), TX);
    expect(sessionRepository.markMfaVerified).toHaveBeenCalledWith(99, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "MFA_ENABLED" }), TX);
    expect(rateLimit.clearRateLimit).toHaveBeenCalledWith("MFA_USER", "7");
  });

  it("rejects a wrong code, audits it and enables nothing", async () => {
    const wrong = totpCode(secret, NOW) === "000000" ? "111111" : "000000";
    await expect(mfaService.confirmEnrolment(user, { code: wrong }, NOW)).rejects.toMatchObject({ code: "MFA_INVALID_CODE" });
    expect(mfaRepository.enableMfa).not.toHaveBeenCalled();
    expect(eventTypes(auditService.recordSafe)).toEqual(["MFA_FAILED"]);
  });

  it("rejects when there is no pending enrolment or it is already confirmed", async () => {
    mfaRepository.findMfa.mockResolvedValue(null);
    await expect(mfaService.confirmEnrolment(user, { code: "123456" }, NOW)).rejects.toMatchObject({ code: "MFA_INVALID_CODE" });
  });

  it("is rate limited before any code is checked", async () => {
    rateLimit.enforceRateLimit.mockRejectedValueOnce(Object.assign(new Error("Too many"), { code: "RATE_LIMITED" }));
    await expect(mfaService.confirmEnrolment(user, { code: "123456" }, NOW)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(mfaRepository.findMfa).not.toHaveBeenCalled();
  });
});

describe("mfaService.verifyLogin", () => {
  beforeEach(() => {
    row.enabled_at = new Date();
  });

  it("accepts a current code once and marks the session verified", async () => {
    mfaRepository.advanceLastUsedStep.mockResolvedValue(true);
    await mfaService.verifyLogin(user, { code: totpCode(secret, NOW) }, NOW);
    expect(mfaRepository.advanceLastUsedStep).toHaveBeenCalledWith(7, STEP);
    expect(sessionRepository.markMfaVerified).toHaveBeenCalledWith(99, TX);
    expect(eventTypes(auditService.record)).toEqual(["MFA_VERIFIED"]);
  });

  it("refuses a replay of an already used time step", async () => {
    mfaRepository.advanceLastUsedStep.mockResolvedValue(false);
    await expect(mfaService.verifyLogin(user, { code: totpCode(secret, NOW) }, NOW)).rejects.toMatchObject({ code: "MFA_INVALID_CODE" });
    expect(sessionRepository.markMfaVerified).not.toHaveBeenCalled();
    expect(eventTypes(auditService.recordSafe)).toEqual(["MFA_FAILED"]);
  });

  it("accepts a single-use recovery code and audits that it was used", async () => {
    mfaRepository.consumeRecoveryCode.mockResolvedValue(true);
    await mfaService.verifyLogin(user, { code: "abcde-23456" }, NOW);
    expect(mfaRepository.consumeRecoveryCode).toHaveBeenCalledWith(7, hashRecoveryCode("abcde-23456"));
    expect(eventTypes(auditService.record)).toEqual(["MFA_RECOVERY_USED"]);
  });

  it("refuses a recovery code that was already used", async () => {
    mfaRepository.consumeRecoveryCode.mockResolvedValue(false);
    await expect(mfaService.verifyLogin(user, { code: "abcde-23456" }, NOW)).rejects.toMatchObject({ code: "MFA_INVALID_CODE" });
  });

  it("refuses when two-factor is not enabled for the user", async () => {
    mfaRepository.findMfa.mockResolvedValue({ ...row, enabled_at: null });
    await expect(mfaService.verifyLogin(user, { code: totpCode(secret, NOW) }, NOW)).rejects.toMatchObject({ code: "MFA_INVALID_CODE" });
  });

  it("validates the input shape first", async () => {
    await expect(mfaService.verifyLogin(user, { code: "12" }, NOW)).rejects.toMatchObject({ name: "ZodError" });
    expect(rateLimit.enforceRateLimit).not.toHaveBeenCalled();
  });
});

describe("mfaService.reset", () => {
  it("forgets the second factor inside the caller's transaction", async () => {
    await mfaService.reset(7, TX);
    expect(mfaRepository.deleteMfa).toHaveBeenCalledWith(7, TX);
  });

  it("refuses a non-numeric user id", async () => {
    await expect(mfaService.reset("abc", TX)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
