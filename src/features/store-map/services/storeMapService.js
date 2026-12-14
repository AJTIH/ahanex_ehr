import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { STORE_MODULES } from "@/features/inventory/constants/inventory-constants";
import * as storeMapRepository from "@/features/store-map/repositories/storeMapRepository";
import { setStoreMapSchema } from "@/features/store-map/validations/store-map-validation";

// The one owner of store_module_map: which department(s) each module draws stock from. Other modules call
// resolveDepartment() inside their own transaction and never read or write the table themselves.

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "store_module_map", ...entry }, conn);
}

export const storeMapService = {
  async list(actor) {
    await requirePermission(actor, "INV.STOREMAP.VIEW");
    const [map, ...eligible] = await Promise.all([
      storeMapRepository.listMap(actor.activeCampusId),
      ...Object.keys(STORE_MODULES).map((code) => storeMapRepository.listDepartmentsForModule(actor.activeCampusId, code)),
    ]);
    const departmentsByModule = Object.fromEntries(Object.keys(STORE_MODULES).map((code, i) => [code, eligible[i]]));
    return { map, departmentsByModule };
  },

  // Replaces the module's rows. Every department must be an active store of this campus (a pharmacy when the module needs one),
  // and the default must be one of them.
  async set(actor, input) {
    await requirePermission(actor, "INV.STOREMAP.EDIT");
    const data = setStoreMapSchema.parse(input);
    const departmentIds = [...new Set(data.departmentIds)];
    if (!departmentIds.includes(data.defaultDepartmentId)) throw errors.validation("The default store must be one of the chosen stores.");
    const allowed = await storeMapRepository.listDepartmentsForModule(actor.activeCampusId, data.moduleCode);
    const allowedIds = new Set(allowed.map((d) => d.id));
    const label = STORE_MODULES[data.moduleCode].label;
    for (const departmentId of departmentIds) {
      if (!allowedIds.has(departmentId)) {
        throw errors.validation(
          STORE_MODULES[data.moduleCode].needsPharmacy ? `${label} can only use an active pharmacy store.` : `${label} can only use an active store.`,
        );
      }
    }
    await withTransaction(async (conn) => {
      await storeMapRepository.deleteModuleRows(actor.activeCampusId, data.moduleCode, conn);
      for (const departmentId of departmentIds) {
        await storeMapRepository.insertRow(
          { campusId: actor.activeCampusId, moduleCode: data.moduleCode, departmentId, isDefault: departmentId === data.defaultDepartmentId, createdBy: actor.id },
          conn,
        );
      }
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: null,
        summary: `Store map for ${label} changed`,
        newValues: { moduleCode: data.moduleCode, departmentIds, defaultDepartmentId: data.defaultDepartmentId },
      });
    });
    return { ok: true };
  },

  // Which department a module draws stock from: the requested one when it is mapped to the module, otherwise the module's default.
  // The chosen department must still be an active store (409 otherwise: stock must never land where Move cannot take it out again);
  // another mapped store is never picked silently in its place. Pharmacy is not required (the migrated PHARMACY -> Main store row).
  // Called by other modules inside their own transaction (`conn`); the caller has already checked its own permission.
  async resolveDepartment(conn, actor, moduleCode, requestedDepartmentId = null) {
    const storeModule = STORE_MODULES[moduleCode];
    if (!storeModule) throw errors.validation("Unknown store module.");
    const rows = await storeMapRepository.listModuleStores(actor.activeCampusId, moduleCode, conn);
    let chosen;
    if (requestedDepartmentId != null) {
      chosen = rows.find((r) => r.departmentId === Number(requestedDepartmentId));
      if (!chosen) throw errors.validation(`This store is not mapped to ${storeModule.label}.`);
    } else {
      chosen = rows.find((r) => r.isDefault);
      if (!chosen) throw errors.conflict(`No store is mapped to ${storeModule.label}.`);
    }
    if (!chosen.usable) {
      throw errors.conflict(`${chosen.departmentName} is mapped to ${storeModule.label} but is inactive or no longer a store. Fix the store map first.`);
    }
    return chosen.departmentId;
  },
};
