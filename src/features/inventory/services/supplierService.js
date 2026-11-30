import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { createSupplierSchema, updateSupplierSchema } from "@/features/inventory/validations/inventory-validation";

// The one owner of the suppliers table. Order inside every write: permission -> validate -> business rules -> one transaction
// (write + audit). Nothing is deleted: "delete" deactivates, so old receipts keep their supplier.

const supplierNotFound = () => new AppError("Supplier not found.", { code: "SUPPLIER_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "suppliers", ...entry }, conn);
}

async function load(actor, id) {
  const supplier = await masterRepository.getSupplier(id);
  if (!supplier || supplier.campusId !== Number(actor.activeCampusId)) throw supplierNotFound();
  return supplier;
}

// The audit row names the supplier and lists what changed, never the contact details.
const changedFields = (before, data) => Object.keys(data).filter((k) => k in before && before[k] !== data[k]);

export const supplierService = {
  async list(actor) {
    await requirePermission(actor, "INV.SUPPLIER.VIEW");
    return masterRepository.listSuppliers(actor.activeCampusId);
  },

  async get(actor, id) {
    await requirePermission(actor, "INV.SUPPLIER.VIEW");
    return load(actor, id);
  },

  async create(actor, input) {
    await requirePermission(actor, "INV.SUPPLIER.ADD");
    const data = createSupplierSchema.parse(input);
    if (await masterRepository.findSupplierByCode(actor.activeCampusId, data.code)) throw errors.conflict("A supplier with this code already exists.");
    if (await masterRepository.findSupplierByName(actor.activeCampusId, data.name)) throw errors.conflict("A supplier with this name already exists.");
    try {
      return await withTransaction(async (conn) => {
        const id = await masterRepository.insertSupplier({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Supplier ${data.code} created`, newValues: { code: data.code, name: data.name } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A supplier with this code or name already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "INV.SUPPLIER.EDIT");
    const data = updateSupplierSchema.parse(input);
    const before = await load(actor, id);
    if (data.code !== before.code) {
      const other = await masterRepository.findSupplierByCode(actor.activeCampusId, data.code);
      if (other && other !== before.id) throw errors.conflict("A supplier with this code already exists.");
    }
    if (data.name !== before.name) {
      const other = await masterRepository.findSupplierByName(actor.activeCampusId, data.name);
      if (other && other !== before.id) throw errors.conflict("A supplier with this name already exists.");
    }
    try {
      await withTransaction(async (conn) => {
        await masterRepository.updateSupplier(before.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: before.id,
          summary: before.isActive && !data.isActive ? `Supplier ${before.code} deactivated` : `Supplier ${before.code} updated`,
          newValues: { changed: changedFields(before, data), isActive: data.isActive },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A supplier with this code or name already exists.");
      throw error;
    }
  },

  async deactivate(actor, id) {
    await requirePermission(actor, "INV.SUPPLIER.EDIT");
    const before = await load(actor, id);
    if (!before.isActive) return;
    await withTransaction(async (conn) => {
      await masterRepository.updateSupplier(before.id, { ...before, isActive: false, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: before.id, summary: `Supplier ${before.code} deactivated`, newValues: { isActive: false } });
    });
  },
};
