import "server-only";
import { resolveScope, scopeAllows } from "@/lib/auth/scope";
import { withTransaction } from "@/lib/db/transaction";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { personIdSchema } from "@/features/profile/validations/profile-validation";

// What the profile's right-hand card shows besides the alerts: the latest changes to this person's profile, from the audit trail.
export const profileActivityService = {
  // Needs the profile View right for this person. Statutory and bank changes are listed only for a viewer who holds BOTH sensitive keys for
  // this person (the same non-auditing check the two sections use to decide "Restricted"): that a bank detail changed is itself sensitive.
  async recentChanges(actor, rawPersonId, { limit = 8 } = {}) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      const { term } = await requireProfileAccess(actor, personId, "HR.PROFILE.VIEW", conn);
      const scope = resolveScope(actor, "HR.SENSITIVE.VIEW");
      const record = term ? { organizationId: term.organization_id, departmentId: term.department_id } : null;
      const includeSensitive = Boolean(actor.sensitiveAccess) && (scope.all || Boolean(record && scopeAllows(scope, record, actor)));
      return profileRepository.listRecentChanges(personId, { includeSensitive, limit }, conn);
    });
  },
};
