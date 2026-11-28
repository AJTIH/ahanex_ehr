import "server-only";
import { redirect, forbidden } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getRequestContext } from "@/lib/auth/request-context";
import { hasAnyScope, resolveScope } from "@/lib/auth/scope";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";

// Pages/layouts: redirect to /login when signed out, and force a password change when required.
// A session that still owes its second factor goes to /mfa first (only /mfa itself opts out).
export async function requireUser({ allowMustChange = false, allowMfaPending = false } = {}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mfaPending && !allowMfaPending) redirect("/mfa");
  if (user.mustChangePassword && !allowMustChange) redirect("/change-password");
  return user;
}

// Server Actions / services: throws UNAUTHENTICATED (401) instead of redirecting.
export async function requireUserOrThrow({ allowMustChange = false, allowMfaPending = false } = {}) {
  const user = await getCurrentUser();
  if (!user) throw errors.unauthenticated();
  if (user.mfaPending && !allowMfaPending) {
    throw new AppError("Two-factor verification is required.", { code: "MFA_REQUIRED", status: 403 });
  }
  if (user.mustChangePassword && !allowMustChange) throw errors.forbidden("Change your password to continue.");
  return user;
}

export function hasPermission(user, code, campusId = user.activeCampusId) {
  if (campusId == null) return false;
  return user.permissions.get(Number(campusId))?.has(code) ?? false;
}

// Resource-level check: the permission must be held through a role assigned for THIS campus.
// Denials are audited (without any secret) and thrown as FORBIDDEN (403).
export async function requirePermission(user, code, campusId = user.activeCampusId) {
  if (hasPermission(user, code, campusId)) return;
  const { ip } = await getRequestContext();
  await auditService.recordSafe({
    actorUserId: user.id,
    campusId: campusId ?? null,
    eventType: "PERMISSION_DENIED",
    entityType: "permission",
    summary: `Denied ${code}`,
    ipAddress: ip,
  });
  throw errors.forbidden();
}

// True when the user holds the permission through ANY assignment, whatever its scope (campus-wide or a smaller part).
// Only for deciding what to offer (module / menu visibility); it never authorises an operation - use requirePermission
// for campus-wide administration and requireScope for scoped data.
export function holdsAnywhere(user, code) {
  return hasPermission(user, code) || Boolean(user.scopedPermissions?.has(code));
}

// Scope-aware check for data that belongs to an organization, a department or a person. Returns the user's scope for
// the permission (see src/lib/auth/scope.js); throws FORBIDDEN, audited, when the user holds the right nowhere. The
// service then limits the query with scopeSql() or checks the one record with scopeAllows().
export async function requireScope(user, code, campusId = user.activeCampusId) {
  const scope = resolveScope(user, code, campusId);
  if (hasAnyScope(scope)) return scope;
  const { ip } = await getRequestContext();
  await auditService.recordSafe({
    actorUserId: user.id,
    campusId: campusId ?? null,
    eventType: "PERMISSION_DENIED",
    entityType: "permission",
    summary: `Denied ${code} (no scope)`,
    ipAddress: ip,
  });
  throw errors.forbidden();
}

// Pages: render app/forbidden.js (403) instead of throwing.
export async function requirePagePermission(user, code, campusId = user.activeCampusId) {
  try {
    await requirePermission(user, code, campusId);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
}
