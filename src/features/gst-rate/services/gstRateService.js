import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import * as gstRateRepository from "@/features/gst-rate/repositories/gstRateRepository";
import { gstRateLabel, isRateInForce, normalizeGstRate } from "@/features/gst-rate/rules/gst-rate-rules";
import { createGstRateSchema, updateGstRateSchema } from "@/features/gst-rate/validations/gst-rate-validation";

// The one owner of gst_rates: the GST % a new goods receipt line (and an item's default) may use. Slabs are an accountant's decision and
// change (revised Sept 2025), so they are master data, never constants. Order inside every write: permission -> validate -> business rules
// -> one transaction (write + audit). Nothing is deleted: "delete" deactivates (retires) the rate.
// A retired rate only stops NEW receipts using it: a batch that already carries it, and every sale of that batch, are never checked again.

const rateNotFound = () => new AppError("GST rate not found.", { code: "GST_RATE_NOT_FOUND", status: 404 });
const duplicate = () => errors.conflict("This GST rate already exists. Edit it instead.");

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "gst_rates", ...entry }, conn);
}

async function load(actor, id) {
  const row = await gstRateRepository.getRate(id);
  if (!row || row.campusId !== Number(actor.activeCampusId)) throw rateNotFound();
  return row;
}

const snapshot = (r) => ({ rate: r.rate, effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo, isActive: r.isActive });

// The rates of the campus in force today, lowest first: [{ id, rate }].
async function ratesInForce(campusId, conn) {
  const today = todayInClinic();
  const rows = conn ? await gstRateRepository.listRates(campusId, conn) : await gstRateRepository.listRates(campusId);
  return rows.filter((r) => isRateInForce(r, today)).map((r) => ({ id: r.id, rate: r.rate }));
}

export const gstRateService = {
  async list(actor) {
    await requirePermission(actor, "INV.GSTRATE.VIEW");
    return gstRateRepository.listRates(actor.activeCampusId);
  },

  async get(actor, id) {
    await requirePermission(actor, "INV.GSTRATE.VIEW");
    return load(actor, id);
  },

  // The rates a new entry may use today (active, effective window covers today): [{ id, rate }].
  async listActive(actor) {
    await requirePermission(actor, "INV.GSTRATE.VIEW");
    return ratesInForce(actor.activeCampusId);
  },

  // The same list for another module's form (receipt screen, item form). The CALLER has already checked its own permission
  // (INV.RECEIPT.ADD, INV.ITEM.VIEW): a receipt clerk needs the dropdown without holding the GST-rates master's own right.
  async optionsFor(campusId) {
    return ratesInForce(campusId);
  },

  // Refuses (400) a rate that is not an active master rate of the campus in force today. Called inside the caller's transaction (`conn`)
  // for every rate a NEW goods receipt line carries, and for an item's default rate. Never called on a sale or when reading a batch.
  async assertUsable(conn, campusId, rate) {
    const wanted = normalizeGstRate(rate);
    if (wanted !== null) {
      const rows = await ratesInForce(campusId, conn);
      if (rows.some((r) => normalizeGstRate(r.rate) === wanted)) return;
    }
    throw errors.validation(
      wanted === null ? "Choose a GST rate from the GST rates master." : `GST ${gstRateLabel(wanted)} is not an active rate in the GST rates master. Choose another rate.`,
    );
  },

  async create(actor, input) {
    await requirePermission(actor, "INV.GSTRATE.ADD");
    const data = createGstRateSchema.parse(input);
    if (await gstRateRepository.findRate(actor.activeCampusId, data.rate)) throw duplicate();
    try {
      return await withTransaction(async (conn) => {
        const id = await gstRateRepository.insertRate({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "CREATE", entityId: id, summary: `GST rate ${gstRateLabel(data.rate)} created`, newValues: { ...data } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw duplicate();
      throw error;
    }
  },

  async update(actor, id, input) {
    await requirePermission(actor, "INV.GSTRATE.EDIT");
    const data = updateGstRateSchema.parse(input);
    const before = await load(actor, id);
    await withTransaction(async (conn) => {
      await gstRateRepository.updateRate(before.id, { ...data, updatedBy: actor.id }, conn);
      await audit(actor, conn, {
        eventType: "UPDATE",
        entityId: before.id,
        summary: before.isActive && !data.isActive ? `GST rate ${gstRateLabel(before.rate)} deactivated` : `GST rate ${gstRateLabel(before.rate)} updated`,
        oldValues: snapshot(before),
        newValues: { ...data },
      });
    });
  },

  // The "delete" button: deactivates (retires) the rate. Existing batches and sales that carry it are not touched.
  async deactivate(actor, id) {
    await requirePermission(actor, "INV.GSTRATE.EDIT");
    const before = await load(actor, id);
    if (!before.isActive) return;
    await withTransaction(async (conn) => {
      await gstRateRepository.updateRate(before.id, { ...before, isActive: false, updatedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "UPDATE", entityId: before.id, summary: `GST rate ${gstRateLabel(before.rate)} deactivated`, oldValues: snapshot(before), newValues: { isActive: false } });
    });
  },
};
