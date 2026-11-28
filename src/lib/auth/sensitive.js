import "server-only";
import { SENSITIVE_ADMIN_ROLES } from "@/constants/permission-catalogue";
import { requireScope } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";

// Sensitive employee data (bank, government IDs, medical, disciplinary, salary) needs TWO keys:
//   1. a role that holds the sensitive permission (HR.SENSITIVE.VIEW, PAYROLL.VIEW), within a scope that covers the record
//   2. the user's own switch "Allow sensitive-data access" (users.sensitive_access), set only by a Super Administrator /
//      Administrator.
// A role alone never opens it, and the switch alone opens nothing. Every read is audited - without the values.

// Who may change the switch: a user holding SUPER_ADMIN or ADMIN for the whole campus (a scoped one does not count).
export function canGrantSensitive(user) {
  return (user.campusWideRoleCodes ?? []).some((code) => SENSITIVE_ADMIN_ROLES.includes(String(code).toUpperCase()));
}

export async function requireSensitiveGrantor(user) {
  if (canGrantSensitive(user)) return;
  const { ip } = await getRequestContext();
  await auditService.recordSafe({
    actorUserId: user.id,
    campusId: user.activeCampusId ?? null,
    eventType: "PERMISSION_DENIED",
    entityType: "permission",
    summary: "Denied change of sensitive-data access",
    ipAddress: ip,
  });
  throw errors.forbidden("Only a Super Administrator or an Administrator can change sensitive-data access.");
}

// The gate for a service that returns sensitive fields. Returns the user's scope for the permission (use scopeSql /
// scopeAllows with it); throws FORBIDDEN, audited with the reason, when either key is missing.
export async function requireSensitive(user, code, campusId = user.activeCampusId) {
  if (!user.sensitiveAccess) {
    const { ip } = await getRequestContext();
    await auditService.recordSafe({
      actorUserId: user.id,
      campusId: campusId ?? null,
      eventType: "PERMISSION_DENIED",
      entityType: "permission",
      summary: `Denied ${code} (sensitive-data access is off)`,
      ipAddress: ip,
    });
    throw errors.forbidden();
  }
  return requireScope(user, code, campusId);
}

// One audit row for a read of sensitive fields: who, which record, which kind of data. Never the values. Pass the
// transaction connection when the read happens inside one. `fields` names the groups read ("bank", "salary", ...).
export async function auditSensitiveRead(user, { entityType, entityId, fields }, conn) {
  const { ip } = await getRequestContext();
  const entry = {
    actorUserId: user.id,
    campusId: user.activeCampusId ?? null,
    eventType: "SENSITIVE_READ",
    entityType,
    entityId: entityId == null ? null : Number(entityId),
    summary: `Viewed sensitive data (${[...fields].join(", ")})`,
    ipAddress: ip,
  };
  if (conn) await auditService.record(entry, conn);
  else await auditService.record(entry);
}
