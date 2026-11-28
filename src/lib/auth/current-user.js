import "server-only";
import { cache } from "react";
import { findCurrentSession } from "@/lib/auth/session";
import { mfaRequiredRoles } from "@/lib/auth/config";
import { mfaStatus } from "@/lib/auth/mfa-status";
import { buildPermissionMaps } from "@/lib/auth/scope";
import * as permissionRepository from "@/features/auth/repositories/permissionRepository";
import * as mfaRepository from "@/features/auth/repositories/mfaRepository";

// The authenticated user for this request (or null). Cached per request so layouts, pages and
// actions share one lookup. Identity and permissions always come from the DB session, never from
// anything the client sends.
export const getCurrentUser = cache(async () => {
  const session = await findCurrentSession();
  if (!session) return null;

  const [campuses, permissionRows, roleCodes, campusWideRoleCodes, mfa] = await Promise.all([
    permissionRepository.findUserCampuses(session.user_id),
    permissionRepository.findUserPermissions(session.user_id),
    permissionRepository.findUserRoleCodes(session.user_id),
    permissionRepository.findCampusWideRoleCodes(session.user_id),
    mfaRepository.findMfa(session.user_id),
  ]);
  const second = mfaStatus({
    roleCodes,
    requiredRoles: mfaRequiredRoles(),
    enabled: Boolean(mfa?.enabled_at),
    userRequired: Boolean(session.mfa_required),
    userDisabled: Boolean(session.mfa_disabled),
    otpEnabled: Boolean(session.otp_enabled),
    verifiedAt: session.mfa_verified_at,
  });

  // permissions: codes held with CAMPUS scope (what every ordinary check means); scopedPermissions: the rights held only
  // for an organization / department / own records, used by the scope-aware helpers (src/lib/auth/scope.js).
  const { campusWide: permissions, scoped: scopedPermissions } = buildPermissionMaps(permissionRows);

  const sessionCampus = session.active_campus_id ? Number(session.active_campus_id) : null;
  const activeCampus =
    campuses.find((p) => Number(p.id) === sessionCampus) ?? campuses[0] ?? null;

  return {
    id: Number(session.user_id),
    sessionId: Number(session.session_id),
    username: session.username,
    email: session.email,
    displayName: session.display_name,
    // The person this login belongs to (users.person_id), or null when no employee is linked. Set by an administrator only.
    personId: session.person_id ? Number(session.person_id) : null,
    mustChangePassword: Boolean(session.must_change_password),
    // A session that owes a second factor is only half signed in: requireUser() / requireUserOrThrow()
    // refuse it everywhere except the /mfa page and sign-out.
    ...second,
    campuses,
    activeCampusId: activeCampus ? Number(activeCampus.id) : null,
    activeCampusName: activeCampus?.name ?? null,
    permissions,
    scopedPermissions,
    // Second key to sensitive employee data (the first is the role's permission): set by a Super Administrator / Administrator.
    // Document module gate: a one-time code unlocks it for a short time on this session (src/features/document/services/docStepUpService.js).
    docUnlocked: Boolean(Number(session.doc_unlocked)),
    docUnlockedUntil: session.doc_unlocked_until ?? null,
    // Document module gate: a one-time code unlocks it for a short time on this session (docStepUpService).
    docUnlocked: Boolean(Number(session.doc_unlocked)),
    docUnlockedUntil: session.doc_unlocked_until ?? null,
    sensitiveAccess: Boolean(session.sensitive_access),
    campusWideRoleCodes,
  };
});
