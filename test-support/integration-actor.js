// A real actor for integration tests: built from the database the way getCurrentUser() builds one (permissions by campus, scoped rights, the
// campus-wide role codes), but without a session. Lets a test call a service exactly as a signed-in person would, so the authorization checks
// run for real instead of being mocked.
import { findCampusWideRoleCodes, findUserPermissions } from "@/features/auth/repositories/permissionRepository";
import { buildPermissionMaps } from "@/lib/auth/scope";

export async function actorFor(userId, activeCampusId) {
  const rows = await findUserPermissions(userId);
  const { campusWide, scoped } = buildPermissionMaps(rows);
  return {
    id: Number(userId),
    username: `it_user_${userId}`,
    displayName: `IT user ${userId}`,
    activeCampusId: Number(activeCampusId),
    permissions: campusWide,
    scopedPermissions: scoped,
    campusWideRoleCodes: await findCampusWideRoleCodes(userId),
    sensitiveAccess: false,
    docUnlocked: false,
  };
}
