import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.5" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(), clearRateLimit: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/sms/sms-sender", () => ({ sendOtpSms: vi.fn() }));
vi.mock("@/features/auth/repositories/mfaRepository", () => ({ findMfa: vi.fn(async () => null), advanceLastUsedStep: vi.fn() }));
vi.mock("@/features/auth/repositories/otpRepository", () => ({ findMobileAndFlag: vi.fn(async () => ({ mobile: "9876543210", otp_enabled: 0 })) }));
vi.mock("@/features/auth/services/appSettingsService", () => ({ appSettingsService: { getDocUnlockMinutes: vi.fn(async () => 15) } }));
vi.mock("@/features/document/repositories/docStepUpRepository", () => ({
  findLatest: vi.fn(),
  invalidateOpen: vi.fn(),
  insertChallenge: vi.fn(async () => 77),
  deleteChallenge: vi.fn(),
  countAttempt: vi.fn(),
  markUsed: vi.fn(async () => true),
  markVerified: vi.fn(async () => true),
  consumeVerifiedFileCode: vi.fn(),
  setUnlockedUntil: vi.fn(),
  clearUnlocked: vi.fn(),
}));

process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64"); // the code hashes are keyed with a server secret

const repo = await import("@/features/document/repositories/docStepUpRepository");
const { sendOtpSms } = await import("@/lib/sms/sms-sender");
const { hashOtp } = await import("@/lib/auth/totp");
const { auditService } = await import("@/services/auditService");
const { docStepUpService } = await import("@/features/document/services/docStepUpService");

const user = makeActor({ id: 9, permissions: ["DOC.DOCUMENT.VIEW"], docUnlocked: false });
const live = (code, patch = {}) => ({ id: 5, code_hash: hashOtp(9, code), attempts: 0, verified_at: null, used_at: null, is_live: 1, age_seconds: 200, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  repo.findLatest.mockResolvedValue(null);
  repo.markUsed.mockResolvedValue(true);
  repo.markVerified.mockResolvedValue(true);
});

describe("send", () => {
  it("texts a 6-digit code to the number on the user's own record and stores only its hash", async () => {
    await docStepUpService.send(user, { purpose: "DOC_UNLOCK" });
    const sent = sendOtpSms.mock.calls[0][0];
    expect(sent.mobile).toBe("9876543210");
    expect(sent.otp).toMatch(/^\d{6}$/);
    const stored = repo.insertChallenge.mock.calls[0][0];
    expect(stored).toMatchObject({ userId: 9, sessionId: user.sessionId, purpose: "DOC_UNLOCK", fileId: null });
    expect(stored.codeHash).toBe(hashOtp(9, sent.otp));
  });

  it("makes the user wait before asking again", async () => {
    repo.findLatest.mockResolvedValue(live("111111", { age_seconds: 10 }));
    await expect(docStepUpService.send(user, { purpose: "DOC_UNLOCK" })).rejects.toMatchObject({ code: "OTP_TOO_SOON" });
    expect(sendOtpSms).not.toHaveBeenCalled();
  });

  it("a file code needs a file id, and an unlock code must not have one", async () => {
    await expect(docStepUpService.send(user, { purpose: "DOC_FILE" })).rejects.toThrow();
    await expect(docStepUpService.send(user, { purpose: "DOC_UNLOCK", fileId: 4 })).rejects.toThrow();
  });

  it("removes the code when the SMS could not be delivered", async () => {
    sendOtpSms.mockRejectedValueOnce(new Error("gateway down"));
    await expect(docStepUpService.send(user, { purpose: "DOC_UNLOCK" })).rejects.toMatchObject({ code: "OTP_SEND_FAILED" });
    expect(repo.deleteChallenge).toHaveBeenCalledWith(77);
  });
});

describe("unlock", () => {
  it("a correct code opens the module for the configured minutes and is used up, in one transaction", async () => {
    repo.findLatest.mockResolvedValue(live("123456"));
    await expect(docStepUpService.unlock(user, { code: "123456" })).resolves.toEqual({ minutes: 15 });
    expect(repo.markUsed).toHaveBeenCalledWith(5, TX);
    expect(repo.setUnlockedUntil).toHaveBeenCalledWith({ sessionId: user.sessionId, minutes: 15 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DOC_UNLOCKED" }), TX);
  });

  it.each([
    ["a wrong code", live("123456"), "654321"],
    ["an expired code", live("123456", { is_live: 0 }), "123456"],
    ["an already used code", live("123456", { used_at: "x" }), "123456"],
    ["too many attempts", live("123456", { attempts: 5 }), "123456"],
    ["no code at all", null, "123456"],
  ])("refuses %s and does not unlock", async (_name, challenge, typed) => {
    repo.findLatest.mockResolvedValue(challenge);
    await expect(docStepUpService.unlock(user, { code: typed })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
    expect(repo.setUnlockedUntil).not.toHaveBeenCalled();
  });

  it("looks only at DOC_UNLOCK codes, so a file code or a sign-in code cannot unlock", async () => {
    await expect(docStepUpService.unlock(user, { code: "123456" })).rejects.toBeTruthy();
    expect(repo.findLatest).toHaveBeenCalledWith({ sessionId: user.sessionId, purpose: "DOC_UNLOCK", fileId: null });
  });

  it("two concurrent submissions of one code: the loser is refused", async () => {
    repo.findLatest.mockResolvedValue(live("123456"));
    repo.markUsed.mockResolvedValue(false);
    await expect(docStepUpService.unlock(user, { code: "123456" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
    expect(repo.setUnlockedUntil).not.toHaveBeenCalled();
  });
});

describe("secure file code", () => {
  it("verifying marks the code for THAT file and does not unlock anything", async () => {
    repo.findLatest.mockResolvedValue(live("123456"));
    await docStepUpService.verifyFileCode(user, { fileId: 41, code: "123456" });
    expect(repo.findLatest).toHaveBeenCalledWith({ sessionId: user.sessionId, purpose: "DOC_FILE", fileId: 41 });
    expect(repo.markVerified).toHaveBeenCalledWith(5, TX);
    expect(repo.setUnlockedUntil).not.toHaveBeenCalled();
  });

  it("consuming succeeds once and then refuses", async () => {
    repo.consumeVerifiedFileCode.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(docStepUpService.consumeFileCode(user, 41, TX)).resolves.toBeUndefined();
    await expect(docStepUpService.consumeFileCode(user, 41, TX)).rejects.toMatchObject({ code: "DOC_FILE_OTP_REQUIRED", status: 403 });
    expect(repo.consumeVerifiedFileCode).toHaveBeenCalledWith({ sessionId: user.sessionId, fileId: 41 }, TX);
  });

  it("lock clears the unlock and is audited", async () => {
    await docStepUpService.lock(user);
    expect(repo.clearUnlocked).toHaveBeenCalledWith(user.sessionId, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DOC_LOCKED" }), TX);
  });
});
