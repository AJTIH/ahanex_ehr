import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.1.1.1", userAgent: "vitest" })) }));
vi.mock("@/lib/auth/rate-limit", () => ({ enforceRateLimit: vi.fn(), clearRateLimit: vi.fn() }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/sms/sms-sender", () => ({ sendOtpSms: vi.fn() }));
vi.mock("@/features/auth/repositories/otpRepository", () => ({
  findMobileAndFlag: vi.fn(),
  findLatest: vi.fn(),
  invalidateOpen: vi.fn(),
  insertChallenge: vi.fn(),
  deleteChallenge: vi.fn(),
  countAttempt: vi.fn(),
  markUsed: vi.fn(),
}));
vi.mock("@/features/auth/repositories/sessionRepository", () => ({ markMfaVerified: vi.fn() }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));

const rateLimit = await import("@/lib/auth/rate-limit");
const { sendOtpSms } = await import("@/lib/sms/sms-sender");
const otpRepository = await import("@/features/auth/repositories/otpRepository");
const sessionRepository = await import("@/features/auth/repositories/sessionRepository");
const { auditService } = await import("@/services/auditService");
const { hashOtp } = await import("@/lib/auth/totp");
const { otpService } = await import("@/features/auth/services/otpService");

const user = { id: 7, username: "jdoe", sessionId: 99, activeCampusId: 1 };
const MOBILE = "9876543210";

beforeAll(() => {
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
});

beforeEach(() => {
  otpRepository.findMobileAndFlag.mockResolvedValue({ mobile: MOBILE, otp_enabled: 1 });
  otpRepository.findLatest.mockResolvedValue(null);
  otpRepository.insertChallenge.mockResolvedValue(55);
  otpRepository.markUsed.mockResolvedValue(true);
  sendOtpSms.mockResolvedValue(undefined);
});

// A challenge as the repository returns it, holding the hash of `code`.
const challenge = (code, patch = {}) => ({
  id: 55,
  user_id: 7,
  code_hash: hashOtp(7, code),
  attempts: 0,
  used_at: null,
  age_seconds: 10,
  is_live: 1,
  ...patch,
});

describe("otpService.send", () => {
  it("texts a 6-digit code to the stored number and stores only its hash", async () => {
    const result = await otpService.send(user);
    const [{ mobile, otp }] = sendOtpSms.mock.calls[0];
    expect(mobile).toBe(MOBILE);
    expect(otp).toMatch(/^\d{6}$/);
    const [row, conn] = otpRepository.insertChallenge.mock.calls[0];
    expect(conn).toBe(TX);
    expect(row).toMatchObject({ userId: 7, sessionId: 99, codeHash: hashOtp(7, otp), ttlSeconds: 300 });
    expect(JSON.stringify(row)).not.toContain(otp);
    expect(result).toEqual({ maskedMobile: "••••••3210", resendInSeconds: 60 });
  });

  it("replaces any earlier open code for the session", async () => {
    await otpService.send(user);
    expect(otpRepository.invalidateOpen).toHaveBeenCalledWith(99, TX);
  });

  it("audits the send with the masked number and never the code or the full number", async () => {
    await otpService.send(user);
    const [entry] = auditService.recordSafe.mock.calls[0];
    expect(entry).toMatchObject({ eventType: "OTP_SENT", actorUserId: 7 });
    const [{ otp }] = sendOtpSms.mock.calls[0];
    expect(JSON.stringify(entry)).not.toContain(otp);
    expect(JSON.stringify(entry)).not.toContain(MOBILE);
  });

  it("refuses a user an administrator has not allowed OTP for", async () => {
    otpRepository.findMobileAndFlag.mockResolvedValue({ mobile: MOBILE, otp_enabled: 0 });
    await expect(otpService.send(user)).rejects.toMatchObject({ code: "OTP_NOT_ALLOWED", status: 403 });
    expect(sendOtpSms).not.toHaveBeenCalled();
  });

  it("refuses when there is no mobile number on file", async () => {
    otpRepository.findMobileAndFlag.mockResolvedValue({ mobile: null, otp_enabled: 1 });
    await expect(otpService.send(user)).rejects.toMatchObject({ code: "OTP_NO_MOBILE" });
    expect(sendOtpSms).not.toHaveBeenCalled();
  });

  it("makes the user wait for the resend cooldown", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("111111", { age_seconds: 20 }));
    await expect(otpService.send(user)).rejects.toMatchObject({ code: "OTP_TOO_SOON", status: 429, retryAfter: 40 });
    expect(sendOtpSms).not.toHaveBeenCalled();
  });

  it("allows another code once the cooldown has passed", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("111111", { age_seconds: 61 }));
    await expect(otpService.send(user)).resolves.toBeTruthy();
  });

  it("is limited per user", async () => {
    await otpService.send(user);
    expect(rateLimit.enforceRateLimit).toHaveBeenCalledWith("OTP_SEND", "7", { ip: "10.1.1.1" });
  });

  it("throws away the stored code when the SMS could not be sent, and says so generically", async () => {
    sendOtpSms.mockRejectedValue(new Error("gateway password=s3cret"));
    const error = await otpService.send(user).catch((e) => e);
    expect(error).toMatchObject({ code: "OTP_SEND_FAILED", status: 502 });
    expect(error.message).not.toContain("s3cret");
    expect(otpRepository.deleteChallenge).toHaveBeenCalledWith(55);
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "OTP_SEND_FAILED" });
  });
});

describe("otpService.verify", () => {
  it("accepts the right code once: marks it used, verifies the session and audits in one transaction", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913"));
    await otpService.verify(user, { code: "482913" });
    expect(otpRepository.markUsed).toHaveBeenCalledWith(55, TX);
    expect(sessionRepository.markMfaVerified).toHaveBeenCalledWith(99, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "OTP_VERIFIED" });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    expect(rateLimit.clearRateLimit).toHaveBeenCalledWith("OTP_VERIFY", "7");
  });

  it("counts the attempt and refuses a wrong code without verifying the session", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913"));
    await expect(otpService.verify(user, { code: "000000" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE", status: 400 });
    expect(otpRepository.countAttempt).toHaveBeenCalledWith(55);
    expect(sessionRepository.markMfaVerified).not.toHaveBeenCalled();
    expect(auditService.recordSafe.mock.calls[0][0]).toMatchObject({ eventType: "OTP_FAILED" });
  });

  it("refuses an expired code, even the right one", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913", { is_live: 0 }));
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
    expect(sessionRepository.markMfaVerified).not.toHaveBeenCalled();
  });

  it("refuses a code that was already used", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913", { used_at: "2026-10-27 10:00:00" }));
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
  });

  it("refuses once the attempt limit is reached, even for the right code", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913", { attempts: 5 }));
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
    expect(otpRepository.countAttempt).not.toHaveBeenCalled();
  });

  it("refuses when no code was ever sent for the session", async () => {
    otpRepository.findLatest.mockResolvedValue(null);
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
  });

  it("refuses a code that was issued to another user", async () => {
    otpRepository.findLatest.mockResolvedValue({ ...challenge("482913"), code_hash: hashOtp(8, "482913") });
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
  });

  it("lets only one of two concurrent submissions succeed", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913"));
    otpRepository.markUsed.mockResolvedValue(false); // the other request used it first
    await expect(otpService.verify(user, { code: "482913" })).rejects.toMatchObject({ code: "OTP_INVALID_CODE" });
    expect(sessionRepository.markMfaVerified).not.toHaveBeenCalled();
  });

  it("rejects anything that is not 6 digits before touching the database", async () => {
    for (const code of ["12345", "1234567", "abcdef", "12 456", ""]) {
      await expect(otpService.verify(user, { code })).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(otpRepository.findLatest).not.toHaveBeenCalled();
  });

  it("is limited per user", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("482913"));
    await otpService.verify(user, { code: "482913" });
    expect(rateLimit.enforceRateLimit).toHaveBeenCalledWith("OTP_VERIFY", "7", { ip: "10.1.1.1" });
  });
});

describe("otpService.describe", () => {
  it("says a code can be sent, where (masked), and the cooldown left", async () => {
    otpRepository.findLatest.mockResolvedValue(challenge("111111", { age_seconds: 15 }));
    await expect(otpService.describe(user)).resolves.toEqual({ canSend: true, maskedMobile: "••••••3210", resendInSeconds: 45 });
  });

  it("says a code cannot be sent without a number or without permission", async () => {
    otpRepository.findMobileAndFlag.mockResolvedValue({ mobile: null, otp_enabled: 1 });
    await expect(otpService.describe(user)).resolves.toMatchObject({ canSend: false, maskedMobile: null });
    otpRepository.findMobileAndFlag.mockResolvedValue({ mobile: MOBILE, otp_enabled: 0 });
    await expect(otpService.describe(user)).resolves.toMatchObject({ canSend: false });
  });

  it("has no cooldown when nothing was sent or the last code was used", async () => {
    await expect(otpService.describe(user)).resolves.toMatchObject({ resendInSeconds: 0 });
    otpRepository.findLatest.mockResolvedValue(challenge("111111", { age_seconds: 5, used_at: "x" }));
    await expect(otpService.describe(user)).resolves.toMatchObject({ resendInSeconds: 0 });
  });
});
