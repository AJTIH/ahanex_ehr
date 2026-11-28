import "server-only";
import { enforceRateLimit, clearRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateSecret,
  hashRecoveryCode,
  otpauthUri,
  verifyTotp,
} from "@/lib/auth/totp";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import * as mfaRepository from "@/features/auth/repositories/mfaRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import { auditService } from "@/services/auditService";
import { mfaCodeSchema } from "@/features/auth/validations/auth-validation";

const INVALID_CODE = "That code is not valid. Check your authenticator app and try again.";
const invalid = () => new AppError(INVALID_CODE, { code: "MFA_INVALID_CODE", status: 400 });

async function recordFailure(user, ip, summary) {
  await auditService.recordSafe({
    actorUserId: user.id,
    eventType: "MFA_FAILED",
    entityType: "users",
    entityId: user.id,
    summary,
    ipAddress: ip,
  });
}

export const mfaService = {
  // Shows the same (pending) secret until it is confirmed, so refreshing the page does not orphan a
  // half-scanned authenticator entry.
  async beginEnrolment(user) {
    const existing = await mfaRepository.findMfa(user.id);
    if (existing?.enabled_at) {
      throw new AppError("Two-factor authentication is already enabled.", { code: "MFA_ALREADY_ENABLED", status: 409 });
    }
    let secret;
    if (existing) {
      secret = decryptSecret(existing.secret_enc);
    } else {
      secret = generateSecret();
      await mfaRepository.insertPendingMfa(user.id, encryptSecret(secret));
    }
    const issuer = process.env.MFA_ISSUER || "Ahanex";
    return { secret, uri: otpauthUri({ secret, account: user.email || user.username, issuer }) };
  },

  // Confirms the first code from the authenticator, switches two-factor on and returns the one-time
  // recovery codes (shown once, stored only as keyed hashes).
  async confirmEnrolment(user, input, now = Date.now()) {
    const { code } = mfaCodeSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("MFA_USER", String(user.id), { ip });

    const row = await mfaRepository.findMfa(user.id);
    if (!row || row.enabled_at) throw invalid();
    const step = verifyTotp(decryptSecret(row.secret_enc), code, now);
    if (step === null) {
      await recordFailure(user, ip, "Two-factor enrolment refused: wrong code");
      throw invalid();
    }

    const { plain, hashes } = generateRecoveryCodes();
    await withTransaction(async (conn) => {
      await mfaRepository.enableMfa(user.id, step, conn);
      await mfaRepository.replaceRecoveryCodes(user.id, hashes, conn);
      await sessionRepository.markMfaVerified(user.sessionId, conn);
      await auditService.record(
        {
          actorUserId: user.id,
          campusId: user.activeCampusId,
          eventType: "MFA_ENABLED",
          entityType: "users",
          entityId: user.id,
          summary: "Two-factor authentication enabled",
          ipAddress: ip,
        },
        conn,
      );
    });
    await clearRateLimit("MFA_USER", String(user.id));
    return { recoveryCodes: plain };
  },

  // Second factor for a session: a current TOTP code (each time-step usable once) or a single-use
  // recovery code.
  async verifyLogin(user, input, now = Date.now()) {
    const { code } = mfaCodeSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("MFA_USER", String(user.id), { ip });

    const row = await mfaRepository.findMfa(user.id);
    if (!row?.enabled_at) throw invalid();

    let event = null;
    if (/^\d{6}$/.test(code)) {
      const step = verifyTotp(decryptSecret(row.secret_enc), code, now);
      if (step !== null && (await mfaRepository.advanceLastUsedStep(user.id, step))) event = "MFA_VERIFIED";
    } else if (code.length >= 10 && code.length <= 12) {
      if (await mfaRepository.consumeRecoveryCode(user.id, hashRecoveryCode(code))) event = "MFA_RECOVERY_USED";
    }
    if (!event) {
      await recordFailure(user, ip, "Two-factor verification refused: wrong code");
      throw invalid();
    }

    await withTransaction(async (conn) => {
      await sessionRepository.markMfaVerified(user.sessionId, conn);
      await auditService.record(
        {
          actorUserId: user.id,
          campusId: user.activeCampusId,
          eventType: event,
          entityType: "users",
          entityId: user.id,
          summary: event === "MFA_RECOVERY_USED" ? "Signed in with a recovery code" : "Two-factor verification passed",
          ipAddress: ip,
        },
        conn,
      );
    });
    await clearRateLimit("MFA_USER", String(user.id));
  },

  // Lost authenticator and no recovery codes: an administrator returns the user to enrolment. The
  // caller (userService) has already checked the permission and audits the action in `conn`.
  async reset(targetUserId, conn) {
    if (!Number.isInteger(Number(targetUserId))) throw errors.validation("Choose a user.");
    await mfaRepository.deleteMfa(targetUserId, conn);
  },
};
