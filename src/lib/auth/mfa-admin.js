import "server-only";
import { SENSITIVE_ADMIN_ROLES } from "@/constants/permission-catalogue";
import { getRequestContext } from "@/lib/auth/request-context";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";

// The per-user "Disable two-factor" switch (users.mfa_disabled) takes a user out of the second-factor step at sign-in.
// Only a user holding SUPER_ADMIN or ADMIN for the whole campus may change it (a scoped role does not count), and
// every change is audited by userService. Same rule as the sensitive-data switch (src/lib/auth/sensitive.js).
export function canManageMfaSwitch(user) {
  return (user.campusWideRoleCodes ?? []).some((code) => SENSITIVE_ADMIN_ROLES.includes(String(code).toUpperCase()));
}

export async function requireMfaSwitchManager(user) {
  if (canManageMfaSwitch(user)) return;
  const { ip } = await getRequestContext();
  await auditService.recordSafe({
    actorUserId: user.id,
    campusId: user.activeCampusId ?? null,
    eventType: "PERMISSION_DENIED",
    entityType: "permission",
    summary: "Denied change of the disable-two-factor switch",
    ipAddress: ip,
  });
  throw errors.forbidden("Only a Super Administrator or an Administrator can change the disable two-factor switch.");
}
