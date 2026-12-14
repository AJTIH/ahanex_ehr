import "server-only";
import { requireScope } from "@/lib/auth/authorization";
import { scopeAllows, scopeSql } from "@/lib/auth/scope";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import * as organizationRepository from "@/features/organization/repositories/organizationRepository";
import { auditService } from "@/services/auditService";
import { updateCampusSchema, updateOrganizationSchema } from "@/features/organization/validations/organization-validation";

const notFound = () => new AppError("Organization not found.", { code: "ORGANIZATION_NOT_FOUND", status: 404 });
const campusNotFound = () => new AppError("Campus not found.", { code: "CAMPUS_NOT_FOUND", status: 404 });
const COLUMNS = { organization: "o.id" };

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

// An organization of another campus does not exist as far as this user is concerned.
const inCampus = (actor, organization) => Number(organization.campus_id) === Number(actor.activeCampusId);
const snapshot = (organization) => ({ name: organization.name, isActive: Boolean(Number(organization.is_active)) });

// The campus is one record, so its rights are campus-wide only (an organization-scoped grant does not reach it).
async function requireCampusWide(actor, permission) {
  const scope = await requireScope(actor, permission);
  if (!scope.all) throw errors.forbidden();
}

export const organizationService = {
  async list(actor) {
    const scope = await requireScope(actor, "ORGANIZATION.VIEW");
    return organizationRepository.listOrganizations(scopeSql(scope, COLUMNS, actor), actor.activeCampusId);
  },

  async get(actor, id) {
    const scope = await requireScope(actor, "ORGANIZATION.VIEW");
    const organization = await organizationRepository.getOrganization(id);
    if (!organization || !inCampus(actor, organization)) throw notFound();
    if (!scopeAllows(scope, { organizationId: organization.id }, actor)) throw errors.forbidden();
    return organization;
  },

  async update(actor, id, input) {
    const data = updateOrganizationSchema.parse(input);
    const scope = await requireScope(actor, "ORGANIZATION.EDIT");
    const organization = await organizationRepository.getOrganization(id);
    if (!organization || !inCampus(actor, organization)) throw notFound();
    if (!scopeAllows(scope, { organizationId: organization.id }, actor)) throw errors.forbidden();
    const before = snapshot(organization);

    if (data.name !== before.name) {
      const same = await organizationRepository.findOrganizationByName(actor.activeCampusId, data.name);
      if (same && Number(same.id) !== Number(id)) throw errors.conflict("An organization with this name already exists in this campus.");
    }
    if (before.isActive && !data.isActive) {
      const used = await organizationRepository.countActiveDependents(id);
      if (used.departments > 0 || used.designations > 0 || used.buildings > 0) {
        throw errors.conflict(
          `Deactivate its ${used.departments} active department(s), ${used.designations} active designation(s) and ${used.buildings} active building(s) first.`,
        );
      }
    }

    await withTransaction(async (conn) => {
      await organizationRepository.updateOrganization(id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "organizations",
        entityId: Number(id),
        summary: before.isActive && !data.isActive ? `Organization ${organization.code} deactivated` : `Organization ${organization.code} updated`,
        oldValues: before,
        newValues: { name: data.name, isActive: data.isActive },
      });
    });
  },

  // The actor's own campus.
  async getCampus(actor) {
    await requireCampusWide(actor, "CAMPUS_PROFILE.VIEW");
    const campus = await organizationRepository.getCampus(actor.activeCampusId);
    if (!campus) throw campusNotFound();
    return campus;
  },

  async updateCampus(actor, input) {
    const data = updateCampusSchema.parse(input);
    await requireCampusWide(actor, "CAMPUS_PROFILE.EDIT");
    const campus = await organizationRepository.getCampus(actor.activeCampusId);
    if (!campus) throw campusNotFound();
    const before = { name: campus.name, timezone: campus.timezone, gstin: campus.gstin ?? null, stateCode: campus.state_code ?? null };

    await withTransaction(async (conn) => {
      await organizationRepository.updateCampus(campus.id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityType: "campuses",
        entityId: Number(campus.id),
        summary: `Campus ${campus.code} updated`,
        oldValues: before,
        newValues: { name: data.name, timezone: data.timezone, gstin: data.gstin, stateCode: data.stateCode },
      });
    });
  },
};
