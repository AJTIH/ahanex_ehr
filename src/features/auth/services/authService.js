import "server-only";
import { authConfig, mfaRequiredRoles } from "@/lib/auth/config";
import { mfaStatus } from "@/lib/auth/mfa-status";
import { hashPassword, passwordNeedsRehash, verifyPassword, verifyAgainstDummy } from "@/lib/auth/password";
import { logger } from "@/lib/logger";
import { enforceRateLimit, clearRateLimit } from "@/lib/auth/rate-limit";
import { getRequestContext } from "@/lib/auth/request-context";
import { createSession, clearSessionCookie } from "@/lib/auth/session";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import * as userRepository from "@/features/auth/repositories/userRepository";
import * as sessionRepository from "@/features/auth/repositories/sessionRepository";
import * as permissionRepository from "@/features/auth/repositories/permissionRepository";
import * as mfaRepository from "@/features/auth/repositories/mfaRepository";
import { auditService } from "@/services/auditService";
import { loginSchema } from "@/features/auth/validations/auth-validation";

// One message for every login failure (unknown user, wrong password, locked, disabled) so the
// response never reveals whether an account exists.
const GENERIC_LOGIN_ERROR = "Invalid user code or password.";

export const authService = {
  async login(input) {
    const { username, password } = loginSchema.parse(input);
    const remember = input?.remember !== false;
    const { ip, userAgent } = await getRequestContext();

    await enforceRateLimit("LOGIN_IP", ip, { ip });
    await enforceRateLimit("LOGIN_USER", username, { ip });

    const user = await userRepository.findByLogin(username);

    // Always spend one Argon2 verification so timing does not reveal whether the user exists.
    const passwordOk = user
      ? await verifyPassword(user.password_hash, password)
      : await verifyAgainstDummy(password);

    const usable = user && user.status === "ACTIVE" && !Number(user.is_locked);

    if (!user || !passwordOk || !usable) {
      if (user && user.status === "ACTIVE" && !passwordOk && !Number(user.is_locked)) {
        const failures = await userRepository.recordFailedLogin(
          user.id,
          authConfig.loginMaxFailures,
          authConfig.loginLockMinutes,
        );
        if (failures >= authConfig.loginMaxFailures) {
          await auditService.recordSafe({
            actorUserId: user.id,
            eventType: "ACCOUNT_LOCKED",
            entityType: "users",
            entityId: user.id,
            summary: "Account temporarily locked after repeated failed logins",
            ipAddress: ip,
          });
        }
      }
      // Failed logins are audited outside any business transaction (database-standard / audit rules).
      await auditService.recordSafe({
        actorUserId: user ? Number(user.id) : null,
        eventType: "LOGIN_FAILED",
        entityType: "users",
        entityId: user ? Number(user.id) : null,
        summary: "Login failed",
        ipAddress: ip,
      });
      throw errors.unauthenticated(GENERIC_LOGIN_ERROR);
    }

    // Hash made with weaker Argon2 parameters than today's: upgrade it now that we hold the plain
    // password. A failure here must never block the sign-in.
    if (passwordNeedsRehash(user.password_hash)) {
      try {
        await userRepository.updatePasswordHash(user.id, await hashPassword(password));
      } catch (error) {
        logger.warn("Password rehash failed", { error, userId: Number(user.id) });
      }
    }

    const [campuses, roleCodes, mfa] = await Promise.all([
      permissionRepository.findUserCampuses(user.id),
      permissionRepository.findUserRoleCodes(user.id),
      mfaRepository.findMfa(user.id),
    ]);
    // A brand-new session has not passed any second factor yet.
    const { mfaPending } = mfaStatus({
      roleCodes,
      requiredRoles: mfaRequiredRoles(),
      enabled: Boolean(mfa?.enabled_at),
      userRequired: Boolean(user.mfa_required),
      userDisabled: Boolean(user.mfa_disabled),
      otpEnabled: Boolean(user.otp_enabled),
      verifiedAt: null,
    });
    const activeCampusId = campuses[0] ? Number(campuses[0].id) : null;

    await withTransaction(async (conn) => {
      await userRepository.recordSuccessfulLogin(user.id, conn);
      await createSession({ userId: user.id, activeCampusId, ip, userAgent, remember }, conn);
      await auditService.record(
        {
          actorUserId: Number(user.id),
          campusId: activeCampusId,
          eventType: "LOGIN_SUCCESS",
          entityType: "users",
          entityId: Number(user.id),
          summary: "User signed in",
          ipAddress: ip,
        },
        conn,
      );
    });
    await clearRateLimit("LOGIN_USER", username);

    return { mustChangePassword: Boolean(user.must_change_password), mfaPending };
  },

  async logout(user) {
    const { ip } = await getRequestContext();
    if (user) {
      await withTransaction(async (conn) => {
        await sessionRepository.revokeById(user.sessionId, "LOGOUT", conn);
        await auditService.record(
          {
            actorUserId: user.id,
            campusId: user.activeCampusId,
            eventType: "LOGOUT",
            entityType: "users",
            entityId: user.id,
            summary: "User signed out",
            ipAddress: ip,
          },
          conn,
        );
      });
    }
    await clearSessionCookie();
  },

  // The signed-in user's own live sessions, with the current one flagged.
  async listSessions(user) {
    const rows = await sessionRepository.listActiveForUser(user.id);
    return rows.map((row) => ({
      id: Number(row.id),
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      isCurrent: Number(row.id) === user.sessionId,
    }));
  },

  // Ends one of the user's OTHER sessions. A session that is not theirs looks like a missing one.
  async revokeSession(user, sessionId) {
    const id = Number(sessionId);
    if (!Number.isInteger(id) || id === user.sessionId) throw errors.validation("Choose another session to end.");
    if ((await sessionRepository.getOwnerId(id)) !== user.id) throw errors.notFound("Session not found.");
    const { ip } = await getRequestContext();
    await withTransaction(async (conn) => {
      await sessionRepository.revokeById(id, "USER", conn);
      await auditService.record(
        {
          actorUserId: user.id,
          campusId: user.activeCampusId,
          eventType: "SESSION_REVOKED",
          entityType: "users",
          entityId: user.id,
          summary: "User ended one of their sessions",
          ipAddress: ip,
        },
        conn,
      );
    });
  },
};
