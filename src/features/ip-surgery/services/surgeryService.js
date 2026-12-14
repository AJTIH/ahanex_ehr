import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as surgeryRepository from "@/features/ip-surgery/repositories/surgeryRepository";
import { createSurgerySchema, updateSurgerySchema } from "@/features/ip-surgery/validations/surgery-validation";

// The one owner of the surgery master. A surgery is switched off, never deleted: service lines point at it.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_surgeries", ...entry }, conn);
}

const duplicate = (error) => {
  if (isDuplicateEntryError(error)) throw errors.conflict("A surgery with this code or name already exists.");
  throw error;
};

// The surgery, only when it belongs to the actor's campus.
async function owned(actor, id, conn) {
  const surgery = await surgeryRepository.getSurgery(Number(id), conn);
  if (!surgery || surgery.campusId !== Number(actor.activeCampusId)) throw errors.notFound("Surgery not found.");
  return surgery;
}

export const surgeryService = {
  async list(actor) {
    await requirePermission(actor, "IP.SURGERY.VIEW");
    return { surgeries: await surgeryRepository.listSurgeries(actor.activeCampusId), canAdd: hasPermission(actor, "IP.SURGERY.ADD"), canEdit: hasPermission(actor, "IP.SURGERY.EDIT") };
  },

  async get(actor, id) {
    await requirePermission(actor, "IP.SURGERY.VIEW");
    return owned(actor, id);
  },

  // Deactivate / activate from the list. Never deleted.
  async setActive(actor, id, isActive) {
    await requirePermission(actor, "IP.SURGERY.EDIT");
    const active = isActive === true;
    return withTransaction(async (conn) => {
      const surgery = await owned(actor, id, conn);
      await surgeryRepository.setSurgeryActive(surgery.id, { isActive: active, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_SURGERY_MASTER_UPDATED", entityId: surgery.id, summary: `Surgery ${surgery.code} ${active ? "activated" : "deactivated"}`, oldValues: { isActive: surgery.isActive }, newValues: { isActive: active } });
      return { id: surgery.id };
    });
  },

  async create(actor, input) {
    await requirePermission(actor, "IP.SURGERY.ADD");
    const data = createSurgerySchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const id = await surgeryRepository.insertSurgery({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "IP_SURGERY_MASTER_CREATED", entityId: id, summary: `Surgery ${data.code} created`, newValues: data });
        return { id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "IP.SURGERY.EDIT");
    const data = updateSurgerySchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        const surgery = await owned(actor, id, conn);
        await surgeryRepository.updateSurgery(surgery.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "IP_SURGERY_MASTER_UPDATED", entityId: surgery.id, summary: `Surgery ${surgery.code} updated`, oldValues: surgery, newValues: data });
        return { id: surgery.id };
      });
    } catch (error) {
      return duplicate(error);
    }
  },
};
