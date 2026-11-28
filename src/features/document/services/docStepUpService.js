import "server-only";
import { randomInt, timingSafeEqual } from "node:crypto";
import { otpPolicy } from "@/lib/auth/config";
import { maskMobile } from "@/lib/auth/mobile";
import { enforceRateLimit, clearRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import { decryptSecret, hashOtp, verifyTotp } from "@/lib/auth/totp";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { sendOtpSms } from "@/lib/sms/sms-sender";
import * as mfaRepository from "@/features/auth/repositories/mfaRepository";
import * as otpRepository from "@/features/auth/repositories/otpRepository";
import { appSettingsService } from "@/features/auth/services/appSettingsService";
import { otpCodeSchema } from "@/features/auth/validations/auth-validation";
import * as stepUpRepository from "@/features/document/repositories/docStepUpRepository";
import { docFileOtpSchema } from "@/features/document/validations/document-access-validation";
import { auditService } from "@/services/auditService";

// One-time codes for the Document module:
//   DOC_UNLOCK  opens the module for the administrator-set time (Settings -> Security) on this session.
//   DOC_FILE    opens ONE secure file once; the code is bound to the session and the file.
// The code goes to the mobile number on the user's own record (never one supplied by the caller). A user who has an
// authenticator app may type its current code instead. Codes are stored only as keyed hashes.

const INVALID = "That code is not valid or has expired. Request a new one and try again.";
const invalid = () => new AppError(INVALID, { code: "OTP_INVALID_CODE", status: 400 });

const sameHash = (a, b) => {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
};

async function audit(user, ip, eventType, summary, conn, extra = {}) {
  const entry = { actorUserId: user.id, campusId: user.activeCampusId, eventType, entityType: "users", entityId: user.id, summary, ipAddress: ip, ...extra };
  if (conn) await auditService.record(entry, conn);
  else await auditService.recordSafe(entry);
}

// Accepts a live SMS code for this exact purpose and file, or (if enrolled) a current authenticator code.
// Returns { challenge } for an SMS code, { totp: true } for an authenticator code. A wrong code only counts an attempt.
async function checkCode(user, { code, purpose, fileId }) {
  const challenge = await stepUpRepository.findLatest({ sessionId: user.sessionId, purpose, fileId });
  const usable =
    challenge && !challenge.used_at && !challenge.verified_at && Boolean(Number(challenge.is_live)) && Number(challenge.attempts) < otpPolicy.maxAttempts;
  if (usable) {
    await stepUpRepository.countAttempt(challenge.id);
    if (sameHash(challenge.code_hash, hashOtp(user.id, code))) return { challenge };
  }
  const mfa = await mfaRepository.findMfa(user.id);
  if (mfa?.enabled_at) {
    const step = verifyTotp(decryptSecret(mfa.secret_enc), code);
    if (step !== null && (await mfaRepository.advanceLastUsedStep(user.id, step))) return { totp: true };
  }
  return null;
}

export const docStepUpService = {
  // What the unlock screen / file prompt needs: can a code be sent, where (masked), cooldown left.
  async describe(user, { purpose = "DOC_UNLOCK", fileId = null } = {}) {
    const scope = docFileOtpSchema.parse({ purpose, fileId });
    const [row, mfa] = await Promise.all([otpRepository.findMobileAndFlag(user.id), mfaRepository.findMfa(user.id)]);
    const latest = await stepUpRepository.findLatest({ sessionId: user.sessionId, purpose: scope.purpose, fileId: scope.fileId });
    const wait = latest && !latest.used_at ? Math.max(0, otpPolicy.resendSeconds - Number(latest.age_seconds)) : 0;
    return {
      canSend: Boolean(row?.mobile),
      maskedMobile: row?.mobile ? maskMobile(row.mobile) : null,
      hasAuthenticator: Boolean(mfa?.enabled_at),
      resendInSeconds: wait,
    };
  },

  async send(user, { purpose = "DOC_UNLOCK", fileId = null } = {}) {
    const input = docFileOtpSchema.parse({ purpose, fileId });
    const { ip } = await getRequestContext();
    const row = await otpRepository.findMobileAndFlag(user.id);
    if (!row?.mobile) {
      throw new AppError("No mobile number is registered for your account. Ask an administrator to add one.", { code: "OTP_NO_MOBILE", status: 409 });
    }
    const scope = { sessionId: user.sessionId, purpose: input.purpose, fileId: input.fileId };
    const latest = await stepUpRepository.findLatest(scope);
    if (latest && !latest.used_at && Number(latest.age_seconds) < otpPolicy.resendSeconds) {
      const retryAfter = otpPolicy.resendSeconds - Number(latest.age_seconds);
      throw new AppError(`Wait ${retryAfter} seconds before asking for another code.`, { code: "OTP_TOO_SOON", status: 429, retryAfter });
    }
    await enforceRateLimit("OTP_SEND", String(user.id), { ip });

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const challengeId = await withTransaction(async (conn) => {
      await stepUpRepository.invalidateOpen(scope, conn);
      return stepUpRepository.insertChallenge({ userId: user.id, ...scope, codeHash: hashOtp(user.id, code), ttlSeconds: otpPolicy.ttlSeconds }, conn);
    });
    try {
      await sendOtpSms({ mobile: row.mobile, otp: code });
    } catch (error) {
      await stepUpRepository.deleteChallenge(challengeId);
      logger.error("Document OTP SMS not sent", { userId: user.id, reason: error?.message });
      await audit(user, ip, "DOC_OTP_SEND_FAILED", "Document one-time code could not be sent");
      throw new AppError("We could not send the code right now. Try again in a minute.", { code: "OTP_SEND_FAILED", status: 502 });
    }
    await audit(user, ip, "DOC_OTP_SENT", `Document one-time code (${input.purpose}) sent to ${maskMobile(row.mobile)}`);
    return { maskedMobile: maskMobile(row.mobile), resendInSeconds: otpPolicy.resendSeconds };
  },

  // Opens the Document module for this session.
  async unlock(user, input) {
    const { code } = otpCodeSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("OTP_VERIFY", String(user.id), { ip });
    const ok = await checkCode(user, { code, purpose: "DOC_UNLOCK", fileId: null });
    if (!ok) {
      await audit(user, ip, "DOC_UNLOCK_FAILED", "Document unlock refused: wrong or expired code");
      throw invalid();
    }
    const minutes = await appSettingsService.getDocUnlockMinutes();
    await withTransaction(async (conn) => {
      if (ok.challenge && !(await stepUpRepository.markUsed(ok.challenge.id, conn))) throw invalid();
      await stepUpRepository.setUnlockedUntil({ sessionId: user.sessionId, minutes }, conn);
      await audit(user, ip, "DOC_UNLOCKED", `Document module unlocked for ${minutes} minutes`, conn);
    });
    await clearRateLimit("OTP_VERIFY", String(user.id));
    return { minutes };
  },

  async lock(user) {
    const { ip } = await getRequestContext();
    await withTransaction(async (conn) => {
      await stepUpRepository.clearUnlocked(user.sessionId, conn);
      await audit(user, ip, "DOC_LOCKED", "Document module locked", conn);
    });
    return { ok: true };
  },

  // Marks the code for ONE secure file as verified; the file open consumes it (consumeFileCode).
  async verifyFileCode(user, input) {
    const { code, fileId } = docFileOtpSchema.parse({ ...input, purpose: "DOC_FILE" });
    otpCodeSchema.parse({ code });
    const { ip } = await getRequestContext();
    await enforceRateLimit("OTP_VERIFY", String(user.id), { ip });
    const ok = await checkCode(user, { code, purpose: "DOC_FILE", fileId });
    if (!ok) {
      await audit(user, ip, "DOC_FILE_OTP_FAILED", "Secure document code refused: wrong or expired code", null, { entityType: "stored_files", entityId: fileId });
      throw invalid();
    }
    await withTransaction(async (conn) => {
      if (ok.challenge) {
        if (!(await stepUpRepository.markVerified(ok.challenge.id, conn))) throw invalid();
      } else {
        // An authenticator code has no stored challenge: record a verified one so the open can consume it exactly once.
        await stepUpRepository.invalidateOpen({ sessionId: user.sessionId, purpose: "DOC_FILE", fileId }, conn);
        await stepUpRepository.insertChallenge(
          { userId: user.id, sessionId: user.sessionId, purpose: "DOC_FILE", fileId, codeHash: "0".repeat(64), ttlSeconds: otpPolicy.ttlSeconds, verified: true },
          conn,
        );
      }
      await audit(user, ip, "DOC_FILE_OTP_VERIFIED", "Secure document code verified", conn, { entityType: "stored_files", entityId: fileId });
    });
    await clearRateLimit("OTP_VERIFY", String(user.id));
    return { ok: true };
  },

  // Called inside the transaction that issues the open link: throws unless one verified, unused, live code exists.
  async consumeFileCode(user, fileId, conn) {
    const consumed = await stepUpRepository.consumeVerifiedFileCode({ sessionId: user.sessionId, fileId: Number(fileId) }, conn);
    if (!consumed) {
      const error = errors.forbidden("Enter the one-time code for this secure document.");
      error.code = "DOC_FILE_OTP_REQUIRED";
      throw error;
    }
  },
};
