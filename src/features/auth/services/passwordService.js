import "server-only";
import { authConfig } from "@/lib/auth/config";
import { requirePermission } from "@/lib/auth/authorization";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "@/lib/auth/password";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import { generateToken, sha256 } from "@/lib/auth/tokens";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { sendMail } from "@/lib/mail/mailer";
import * as userRepository from "@/features/auth/repositories/userRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import * as passwordResetRepository from "@/features/auth/repositories/passwordResetRepository";
import * as passwordHistoryRepository from "@/features/auth/repositories/passwordHistoryRepository";
import { auditService } from "@/services/auditService";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from "@/features/auth/validations/auth-validation";

const INVALID_TOKEN = "This reset link is invalid or has expired. Please request a new one.";

// True when `plain` matches the account's current password or one of its recent ones.
async function isReusedPassword(userId, currentHash, plain, conn) {
  const depth = authConfig.passwordHistoryDepth;
  const previous = [currentHash, ...(await passwordHistoryRepository.recentHashes(userId, depth - 1, conn))];
  for (const stored of previous) {
    if (await verifyPassword(stored, plain)) return true;
  }
  return false;
}

const reusedError = () =>
  errors.validation(`Choose a password you have not used in your last ${authConfig.passwordHistoryDepth} passwords.`);

export const passwordService = {
  // A. Change password for a signed-in user.
  async changePassword(user, input) {
    const { currentPassword, newPassword } = changePasswordSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("CHANGE_PW", String(user.id), { ip });

    const record = await userRepository.findAuthById(user.id);
    if (!record || !(await verifyPassword(record.password_hash, currentPassword))) {
      await auditService.recordSafe({
        actorUserId: user.id,
        eventType: "PASSWORD_CHANGE_FAILED",
        entityType: "users",
        entityId: user.id,
        summary: "Change password rejected: current password incorrect",
        ipAddress: ip,
      });
      throw new AppError("Your current password is incorrect.", {
        code: "VALIDATION_ERROR",
        status: 400,
      });
    }
    if (newPassword === currentPassword) {
      throw errors.validation("The new password must be different from the current one.");
    }
    const policy = validatePasswordPolicy(newPassword, { username: user.username, email: user.email });
    if (!policy.ok) throw errors.validation(policy.message);
    if (await isReusedPassword(user.id, record.password_hash, newPassword)) throw reusedError();

    const passwordHash = await hashPassword(newPassword);
    await withTransaction(async (conn) => {
      await userRepository.updatePassword(user.id, passwordHash, conn);
      await passwordHistoryRepository.insert(user.id, passwordHash, conn);
      // Policy: keep the current session, sign out every other device.
      const revoked = await sessionRepository.revokeAllForUser(
        user.id,
        "PASSWORD_CHANGE",
        user.sessionId,
        conn,
      );
      await auditService.record(
        {
          actorUserId: user.id,
          campusId: user.activeCampusId,
          eventType: "PASSWORD_CHANGED",
          entityType: "users",
          entityId: user.id,
          summary: `Password changed; ${revoked} other session(s) revoked`,
          ipAddress: ip,
        },
        conn,
      );
    });

    if (record.email) {
      await sendMail({
        to: record.email,
        subject: "Your password was changed",
        text: "Your Indo-Africa Steel ERP password was just changed. If this was not you, contact your administrator immediately.",
      });
    }
  },

  // B1. Forgot password — identical response whether or not the account exists.
  async requestReset(input) {
    const { email } = forgotPasswordSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("RESET_IP", ip, { ip });
    await enforceRateLimit("RESET_EMAIL", email, { ip });

    const user = await userRepository.findActiveByEmail(email);
    if (!user) return; // generic success for the caller

    const token = generateToken();
    await withTransaction(async (conn) => {
      await passwordResetRepository.invalidateOpenTokens(user.id, conn);
      await passwordResetRepository.insertToken(
        { userId: user.id, tokenHash: sha256(token), minutes: authConfig.resetTokenMinutes, ip },
        conn,
      );
      await auditService.record(
        {
          actorUserId: null,
          eventType: "PASSWORD_RESET_REQUESTED",
          entityType: "users",
          entityId: Number(user.id),
          summary: "Password reset requested",
          ipAddress: ip,
        },
        conn,
      );
    });

    const link = `${process.env.APP_URL}/reset-password?token=${token}`;
    await sendMail({
      to: user.email,
      subject: "Reset your password",
      text: `Use this link to reset your password. It works once and expires in ${authConfig.resetTokenMinutes} minutes:\n\n${link}\n\nIf you did not request this, ignore this email.`,
    });
  },

  // B3. An administrator issues a set-password link for a user: emailed to them, or returned so the
  // administrator can hand it over (people without a mailbox, first-day onboarding). Older open links
  // of that user stop working. The link is returned once and only its hash is stored.
  async issueAdminLink(actor, userId, { sendEmail = false } = {}) {
    await requirePermission(actor, "USER.EDIT");
    const target = await userRepository.findAuthById(Number(userId));
    if (!target) throw errors.notFound("User not found.");
    if (target.status !== "ACTIVE") throw errors.validation("Activate this user before issuing a password link.");
    if (sendEmail && !target.email) throw errors.validation("This user has no email address. Copy the link instead.");

    const { ip } = await getRequestContext();
    const token = generateToken();
    await withTransaction(async (conn) => {
      await passwordResetRepository.invalidateOpenTokens(target.id, conn);
      await passwordResetRepository.insertToken(
        { userId: target.id, tokenHash: sha256(token), minutes: authConfig.inviteTokenHours * 60, ip, purpose: "INVITE" },
        conn,
      );
      await auditService.record(
        {
          actorUserId: actor.id,
          campusId: actor.activeCampusId,
          eventType: "PASSWORD_RESET_BY_ADMIN",
          entityType: "users",
          entityId: Number(target.id),
          summary: `Set-password link issued for ${target.username}${sendEmail ? " (emailed)" : ""}`,
          ipAddress: ip,
        },
        conn,
      );
    });

    const link = `${process.env.APP_URL}/reset-password?token=${token}`;
    if (sendEmail) {
      await sendMail({
        to: target.email,
        subject: "Set your password",
        text: `An administrator has set up access for you. Use this link to choose your password. It works once and expires in ${authConfig.inviteTokenHours} hours:\n\n${link}`,
      });
    }
    return { link, emailed: sendEmail };
  },

  // B2. Submit a new password with the emailed token.
  async resetPassword(input) {
    const { token, password } = resetPasswordSchema.parse(input);
    const { ip } = await getRequestContext();
    await enforceRateLimit("RESET_SUBMIT_IP", ip, { ip });

    // Fail fast on a common password before the slow hash; the personal-data check needs the
    // account, so it runs inside the transaction below (a failure there rolls the token back).
    const generic = validatePasswordPolicy(password);
    if (!generic.ok) throw errors.validation(generic.message);

    const passwordHash = await hashPassword(password); // slow work before taking locks

    const userId = await withTransaction(async (conn) => {
      // Atomic single-use consume: concurrent submissions of the same token cannot both succeed.
      const id = await passwordResetRepository.consumeToken(sha256(token), conn);
      if (!id) throw new AppError(INVALID_TOKEN, { code: "INVALID_TOKEN", status: 400 });

      const account = await userRepository.findAuthById(id, conn);
      if (!account || account.status === "DISABLED") {
        throw new AppError(INVALID_TOKEN, { code: "INVALID_TOKEN", status: 400 });
      }
      const policy = validatePasswordPolicy(password, { username: account.username, email: account.email });
      if (!policy.ok) throw errors.validation(policy.message);
      if (await isReusedPassword(id, account.password_hash, password, conn)) throw reusedError();
      await userRepository.updatePassword(id, passwordHash, conn);
      await passwordHistoryRepository.insert(id, passwordHash, conn);
      await sessionRepository.revokeAllForUser(id, "PASSWORD_RESET", null, conn);
      await auditService.record(
        {
          actorUserId: null,
          eventType: "PASSWORD_RESET_COMPLETED",
          entityType: "users",
          entityId: Number(id),
          summary: "Password reset completed; all sessions revoked",
          ipAddress: ip,
        },
        conn,
      );
      return id;
    });

    const account = await userRepository.findAuthById(userId);
    if (account?.email) {
      await sendMail({
        to: account.email,
        subject: "Your password was changed",
        text: "Your Indo-Africa Steel ERP password was just reset. If this was not you, contact your administrator immediately.",
      });
    } else {
      logger.info("Password reset completed for user without email", { userId });
    }
  },
};
