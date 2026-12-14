import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import { createItemSchema, updateItemSchema } from "@/features/inventory/validations/inventory-validation";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import { sameGstRate } from "@/features/gst-rate/rules/gst-rate-rules";

// The one owner of the items table (the item categories are a CLINIC_MASTERS list). Order inside every write: permission -> validate ->
// business rules -> one transaction (write + audit). Nothing is deleted: "delete" deactivates.

const itemNotFound = () => new AppError("Item not found.", { code: "ITEM_NOT_FOUND", status: 404 });
const CATEGORIES = CLINIC_MASTERS["item-categories"];

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "items", ...entry }, conn);
}

async function load(actor, id) {
  const item = await masterRepository.getItem(id);
  if (!item || item.campusId !== Number(actor.activeCampusId)) throw itemNotFound();
  return item;
}

// The category must exist in this campus and be in use (an existing item may keep one that was deactivated later).
async function assertCategory(actor, categoryId, keepId = null) {
  const row = await clinicMasterRepository.getRow(CATEGORIES, categoryId);
  if (!row || Number(row.campus_id) !== Number(actor.activeCampusId)) throw errors.validation("Choose an item category that exists.");
  if (!Number(row.is_active) && Number(categoryId) !== Number(keepId)) throw errors.validation("Choose an item category that is in use.");
}

// The default GST rate must be an active rate of the GST rates master in force today; an existing item may keep the one it has even after
// that rate was retired (keepRate).
async function assertDefaultGstRate(actor, rate, keepRate = null) {
  if (rate === null || rate === undefined) return;
  if (keepRate !== null && sameGstRate(rate, keepRate)) return;
  await gstRateService.assertUsable(null, actor.activeCampusId, rate); // no transaction yet: read with the pool
}

// The preferred supplier must be a supplier of this campus, in use (an existing item may keep one that was deactivated later).
async function assertPreferredSupplier(actor, supplierId, keepId = null) {
  if (supplierId === null || supplierId === undefined) return;
  const supplier = await masterRepository.getSupplier(supplierId);
  if (!supplier || supplier.campusId !== Number(actor.activeCampusId)) throw errors.validation("Choose a preferred supplier that exists.");
  if (!supplier.isActive && Number(supplierId) !== Number(keepId)) throw errors.validation("Choose a preferred supplier that is in use.");
}

const snapshot = (i) => ({
  code: i.code,
  name: i.name,
  categoryId: i.categoryId,
  unit: i.unit,
  reorderLevel: i.reorderLevel,
  trackExpiry: i.trackExpiry,
  hsnCode: i.hsnCode,
  defaultGstRate: i.defaultGstRate,
  reorderQuantity: i.reorderQuantity,
  preferredSupplierId: i.preferredSupplierId,
  isActive: i.isActive,
});

export const itemService = {
  async list(actor) {
    await requirePermission(actor, "INV.ITEM.VIEW");
    return masterRepository.listItems(actor.activeCampusId);
  },

  async get(actor, id) {
    await requirePermission(actor, "INV.ITEM.VIEW");
    const item = await load(actor, id);
    return { ...item, hasStock: (await masterRepository.countBatches(item.id)) > 0 }; // the unit is locked once stock exists
  },

  async categoryOptions(actor, { includeCategoryId = null } = {}) {
    await requirePermission(actor, "INV.ITEM.VIEW");
    const rows = await clinicMasterRepository.listRows(CATEGORIES, actor.activeCampusId);
    return rows.filter((c) => Number(c.is_active) || Number(c.id) === Number(includeCategoryId)).map((c) => ({ id: Number(c.id), name: c.name }));
  },

  // The GST rates in force and the suppliers in use, for the item form's dropdowns. An existing item's own (retired) rate and
  // (deactivated) supplier are kept in the lists so the form can show them.
  async purchaseOptions(actor, { includeRate = null, includeSupplierId = null } = {}) {
    await requirePermission(actor, "INV.ITEM.VIEW");
    const [rates, suppliers] = await Promise.all([gstRateService.optionsFor(actor.activeCampusId), masterRepository.listSuppliers(actor.activeCampusId)]);
    const gstRates = rates.map((r) => r.rate);
    if (includeRate !== null && !gstRates.some((r) => sameGstRate(r, includeRate))) gstRates.push(String(includeRate));
    return {
      gstRates,
      suppliers: suppliers.filter((s) => s.isActive || s.id === Number(includeSupplierId)).map((s) => ({ id: s.id, name: s.name })),
    };
  },

  async create(actor, input) {
    await requirePermission(actor, "INV.ITEM.ADD");
    const data = createItemSchema.parse(input);
    await assertCategory(actor, data.categoryId);
    await assertDefaultGstRate(actor, data.defaultGstRate);
    await assertPreferredSupplier(actor, data.preferredSupplierId);
    if (await masterRepository.findItemByCode(actor.activeCampusId, data.code)) throw errors.conflict("An item with this code already exists.");
    if (await masterRepository.findItemByName(actor.activeCampusId, data.name)) throw errors.conflict("An item with this name already exists.");
    try {
      return await withTransaction(async (conn) => {
        const id = await masterRepository.insertItem({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `Item ${data.code} created`, newValues: { ...data } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("An item with this code or name already exists.");
      throw error;
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "INV.ITEM.EDIT");
    const data = updateItemSchema.parse(input);
    const before = await load(actor, id);
    await assertCategory(actor, data.categoryId, before.categoryId);
    await assertDefaultGstRate(actor, data.defaultGstRate, before.defaultGstRate);
    await assertPreferredSupplier(actor, data.preferredSupplierId, before.preferredSupplierId);
    if (data.code !== before.code) {
      const other = await masterRepository.findItemByCode(actor.activeCampusId, data.code);
      if (other && other !== before.id) throw errors.conflict("An item with this code already exists.");
    }
    if (data.name !== before.name) {
      const other = await masterRepository.findItemByName(actor.activeCampusId, data.name);
      if (other && other !== before.id) throw errors.conflict("An item with this name already exists.");
    }
    // Stock already received under this item must not lose its expiry dates, or change its unit under the quantities.
    if (data.unit !== before.unit && (await masterRepository.countBatches(before.id)) > 0) throw errors.validation("This item already has stock, so its unit cannot change.");
    if (before.isActive && !data.isActive && (await masterRepository.countStockedBatches(before.id)) > 0) {
      throw errors.conflict("This item still has stock on hand. Issue or write it off first.");
    }
    try {
      await withTransaction(async (conn) => {
        await masterRepository.updateItem(before.id, { ...data, updatedBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "UPDATE",
          entityId: before.id,
          summary: before.isActive && !data.isActive ? `Item ${before.code} deactivated` : `Item ${before.code} updated`,
          oldValues: snapshot(before),
          newValues: { ...data },
        });
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("An item with this code or name already exists.");
      throw error;
    }
  },

  // The "delete" button: deactivates. An item with stock on hand cannot be switched off.
  async deactivate(actor, id) {
    await requirePermission(actor, "INV.ITEM.EDIT");
    const before = await load(actor, id);
    if (!before.isActive) return;
    if ((await masterRepository.countStockedBatches(before.id)) > 0) throw errors.conflict("This item still has stock on hand. Issue or write it off first.");
    await withTransaction(async (conn) => {
      await masterRepository.updateItem(before.id, { ...before, isActive: false, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: before.id, summary: `Item ${before.code} deactivated`, oldValues: snapshot(before), newValues: { isActive: false } });
    });
  },
};
