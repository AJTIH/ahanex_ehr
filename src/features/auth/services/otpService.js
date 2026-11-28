import "server-only";
import { randomInt, timingSafeEqual } from "node:crypto";
import { otpPolicy } from "@/lib/auth/config";
import { maskMobile } from "@/lib/auth/mobile";
import { enforceRateLimit, clearRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import { hashOtp } from "@/lib/auth/totp";
import { withTransaction } from "@/lib/db/transaction";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { sendOtpSms } from "@/lib/sms/sms-sender";
import * as otpRepository from "@/features/auth/repositories/otpRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import { auditService } from "@/services/auditService";
import { otpCodeSchema } from "@/features/auth/validations/auth-validation";

const INVALID_CODE = "That code is not valid or has expired. Request a new one and try again.";
const invalid = () => new AppError(INVALID_CODE, { code: "OTP_INVALID_CODE", status: 400 });

const sameHash = (a, b) => {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
};

async function audit(user, ip, eventType, summary, conn) {
  const entry = {
    actorUserId: user.id,
    campusId: user.activeCampusId,
    eventType,
    entityType: "users",
    entityId: user.id,
    summary,
    ipAddress: ip,
  };
  if (conn) await auditService.record(entry, conn);
  else await auditService.recordSafe(entry);
}

// SMS one-time code as a second sign-in factor. Only for a user whose administrator ticked "Allow OTP sign-in"
// and who has a mobile number on file; the code goes to that number only, never to one the caller supplies.
export const otpService = {
  // What the sign-in screen needs: whether a code can be sent and where (masked), and how long to wait.
  async describe(user) {
    const row = await otpRepository.findMobileAndFlag(user.id);
    const latest = await otpRepository.findLatest(user.sessionId);
    const wait = latest && !latest.used_at ? Math.max(0, otpPolicy.resendSeconds - Number(latest.age_seconds)) : 0;
    return {
      canSend: Boolean(row?.otp_enabled && row?.mobile),
      maskedMobile: row?.mobile ? maskMobile(row.mobile) : null,
      resendInSeconds: wait,
    };
  },

  async send(user) {
    const { ip } = await getRequestContext();
    const row = await otpRepository.findMobileAndFlag(user.id);
    if (!row?.otp_enabled) {
      throw new AppError("SMS sign-in codes are not enabled for your account.", { code: "OTP_NOT_ALLOWED", status: 403 });
    }
    if (!row.mobile) {
      throw new AppError("No mobile number is registered for your account. Ask an administrator to add one.", {
        code: "OTP_NO_MOBILE",
        status: 409,
      });
    }

    const latest = await otpRepository.findLatest(user.sessionId);
    if (latest && !latest.used_at && Number(latest.age_seconds) < otpPolicy.resendSeconds) {
      const retryAfter = otpPolicy.resendSeconds - Number(latest.age_seconds);
      throw new AppError(`Wait ${retryAfter} seconds before asking for another code.`, {
        code: "OTP_TOO_SOON",
        status: 429,
        retryAfter,
      });
    }
    await enforceRateLimit("OTP_SEND", String(user.id), { ip });

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const challengeId = await withTransaction(async (conn) => {
      await otpRepository.invalidateOpen(user.sessionId, conn);
      return otpRepository.insertChallenge(
        { userId: user.id, sessionId: user.sessionId, codeHash: hashOtp(user.id, code), ttlSeconds: otpPolicy.ttlSeconds },
        conn,
      );
    });

    try {
      await sendOtpSms({ mobile: row.mobile, otp: code });
    } catch (error) {
      // Not delivered, so the code must not stay valid.
      await otpRepository.deleteChallenge(challengeId);
      logger.error("OTP SMS not sent", { userId: user.id, reason: error?.message });
      await audit(user, ip, "OTP_SEND_FAILED", "SMS sign-in code could not be sent");
      throw new AppError("We could not send the SMS code right now. Try again in a minute.", { code: "OTP_SEND_FAILED", status: 502 });
    }

    await audit(user, ip, "OTP_SENT", `SMS sign-in code sent to ${maskMobile(row.mobile)}`);
    return { maskedMobile: maskMobile(row.mobile), resendInSeconds: otpPolicy.resendSeconds };
  },

  async verify(user, input) {
    const { code } = otpCodeSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("OTP_VERIFY", String(user.id), { ip });

    const challenge = await otpRepository.findLatest(user.sessionId);
    const usable = challenge && !challenge.used_at && Boolean(Number(challenge.is_live)) && Number(challenge.attempts) < otpPolicy.maxAttempts;
    if (!usable) {
      await audit(user, ip, "OTP_FAILED", "SMS sign-in code refused: none valid");
      throw invalid();
    }

    await otpRepository.countAttempt(challenge.id);
    if (!sameHash(challenge.code_hash, hashOtp(user.id, code))) {
      await audit(user, ip, "OTP_FAILED", "SMS sign-in code refused: wrong code");
      throw invalid();
    }

    await withTransaction(async (conn) => {
      if (!(await otpRepository.markUsed(challenge.id, conn))) throw invalid();
      await sessionRepository.markMfaVerified(user.sessionId, conn);
      await audit(user, ip, "OTP_VERIFIED", "Signed in with an SMS code", conn);
    });
    await clearRateLimit("OTP_VERIFY", String(user.id));
  },
};
