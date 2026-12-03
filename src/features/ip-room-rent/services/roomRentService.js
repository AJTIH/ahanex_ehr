import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import * as roomRentRepository from "@/features/ip-room-rent/repositories/roomRentRepository";
import { ITEM_LABELS, LABELS, TARIFF_ITEMS } from "@/features/ip-room-rent/constants/room-rent-constants";
import { addonDays, amountOf, chargePeriods, discountOf, fromPaise, resolveRate, toPaise } from "@/features/ip-room-rent/rules/rent-rules";
import { addonSchema, cancelChargeSchema, discountSchema, policySchema, tariffSchema } from "@/features/ip-room-rent/validations/room-rent-validation";

// The one owner of room tariffs, the room rent policy, add-ons and room rent charges. The rent of an admission is worked out from its bed allocations, the
// policy it started under and the tariff in force on each day, and written as one line per period; a period already charged (even a cancelled line) is never
// charged again. Lines are never edited or deleted: a discount or a cancellation is recorded with its reason. Order inside every write: permission -> validate
// -> business rules -> one transaction (rows + audit).

const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_room_charges", ...entry }, conn);
}

async function loadAdmission(actor, id) {
  const admission = await roomRentRepository.getAdmissionForRent(id);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

const rowsForRules = (rows) => rows.map((t) => ({ id: t.id, itemCode: t.itemCode, bedId: t.bedId, payer: t.payer, rate: t.rate, effectiveFrom: t.effectiveFrom }));

// Works out and writes what the admission has earned so far. Returns { added, missing } where `missing` lists the periods that have no rate in force.
async function generate(actor, conn, admission, now = new Date()) {
  if (admission.status !== "ADMITTED") throw errors.validation("Room rent is only worked out for an admission that stands.");
  const [stayData, tariffs, addons, keys] = await Promise.all([
    ipBedService.forAdmission(admission.id),
    roomRentRepository.listTariffs(actor.activeCampusId, conn),
    roomRentRepository.listAddons(admission.id, conn),
    roomRentRepository.listChargeKeys(admission.id, conn),
  ]);
  const rows = rowsForRules(tariffs);
  const today = todayInClinic(now);

  // The policy the admission started under: taken from the setting at the first generation and kept.
  let basis = await roomRentRepository.getBasis(admission.id, conn);
  if (!basis && stayData.stays.length > 0) {
    basis = (await roomRentRepository.getSettings(actor.activeCampusId, conn)) ?? { policy: "CALENDAR_DAY", cutoffTime: "12:00" };
    await roomRentRepository.insertBasis(admission.id, basis, conn);
  }

  const stays = stayData.stays.map((s) => ({ bedId: s.bedId, category: s.category, start: s.allocatedAt, end: s.releasedAt, label: `${s.roomName} bed ${s.bedNo}` }));
  const labelOfBed = new Map(stays.map((s) => [s.bedId, s.label]));
  const periods = basis ? chargePeriods(stays, now, basis) : [];
  const wanted = [
    ...periods.map((p) => ({ ...p, kind: "ROOM", itemCode: p.category, description: `${LABELS.category[p.category] ?? p.category} · ${labelOfBed.get(p.bedId) ?? ""}`.trim() })),
    ...addons.flatMap((a) => addonDays({ code: a.code, fromDate: a.fromDate, toDate: a.toDate }, today).map((d) => ({ ...d, kind: "ADDON", itemCode: a.code, bedId: null, fraction: 1, description: LABELS.addon[a.code] ?? a.code }))),
  ];

  let added = 0;
  const missing = [];
  for (const p of wanted) {
    if (keys.has(p.key)) continue;
    const tariff = resolveRate(rows, { itemCode: p.itemCode, bedId: p.bedId, payer: admission.insuranceType, onDate: p.chargeDate });
    if (!tariff) {
      missing.push({ date: p.chargeDate, item: ITEM_LABELS[p.itemCode] ?? p.itemCode });
      continue;
    }
    const ok = await roomRentRepository.insertCharge({ campusId: actor.activeCampusId, admissionId: admission.id, periodKey: p.key, chargeDate: p.chargeDate, kind: p.kind, itemCode: p.itemCode, bedId: p.bedId, description: p.description.slice(0, 120), fraction: p.fraction, rate: tariff.rate, amount: amountOf(tariff.rate, p.fraction), tariffId: tariff.id, createdBy: actor.id }, conn);
    if (ok) added += 1;
  }
  if (added > 0) await audit(actor, conn, { eventType: "ROOM_RENT_GENERATED", entityId: admission.id, entityType: "ip_admissions", summary: `Room rent of ${admission.ipNo}: ${added} line${added === 1 ? "" : "s"} added`, newValues: { admissionId: admission.id, added, policy: basis?.policy ?? null } });
  return { added, missing };
}

export const roomRentService = {
  // ---- tariff and policy ----
  async tariff(actor) {
    await requirePermission(actor, "IP.RENTTARIFF.VIEW");
    const [rows, beds] = await Promise.all([roomRentRepository.listTariffs(actor.activeCampusId), hasPermission(actor, "IP.RENTTARIFF.ADD") ? roomRentRepository.listBedChoices(actor.activeCampusId) : []]);
    return { rows, beds, today: todayInClinic(), canAdd: hasPermission(actor, "IP.RENTTARIFF.ADD") };
  },

  // A new rate from a date (a row is never changed: a rate change is a new row). A bed-wise rate must name a bed of the right category.
  async addTariff(actor, input) {
    await requirePermission(actor, "IP.RENTTARIFF.ADD");
    const data = tariffSchema.parse(input);
    const item = TARIFF_ITEMS.find((i) => i.value === data.itemCode);
    if (data.bedId !== null) {
      if (item.kind !== "ROOM") throw errors.validation("A bed-wise rate is only for a bed category.");
      const bed = await roomRentRepository.getBedOfCampus(actor.activeCampusId, data.bedId);
      if (!bed || bed.category !== data.itemCode) throw errors.validation("Choose a bed of that category.");
    }
    try {
      return await withTransaction(async (conn) => {
        const id = await roomRentRepository.insertTariff({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "ROOM_TARIFF_ADDED", entityType: "room_tariffs", entityId: id, summary: `Rate for ${ITEM_LABELS[data.itemCode]} from ${data.effectiveFrom}`, newValues: { itemCode: data.itemCode, bedId: data.bedId, payer: data.payer, rate: data.rate, effectiveFrom: data.effectiveFrom } });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A rate for this item, payer and date already exists. Choose another date.");
      throw error;
    }
  },

  async policy(actor) {
    await requirePermission(actor, "IP.RENTTARIFF.VIEW");
    const current = (await roomRentRepository.getSettings(actor.activeCampusId)) ?? { policy: "CALENDAR_DAY", cutoffTime: "12:00", isDefault: true };
    return { ...current, canEdit: hasPermission(actor, "IP.RENTTARIFF.EDIT") };
  },

  // Changes the policy for admissions that start charging from now on; a stay already charging keeps the policy it started under.
  async updatePolicy(actor, input) {
    await requirePermission(actor, "IP.RENTTARIFF.EDIT");
    const data = policySchema.parse(input);
    return withTransaction(async (conn) => {
      const before = await roomRentRepository.getSettings(actor.activeCampusId, conn);
      await roomRentRepository.upsertSettings(actor.activeCampusId, { ...data, userId: actor.id }, conn);
      await audit(actor, conn, { eventType: "ROOM_RENT_POLICY_CHANGED", entityType: "room_rent_settings", entityId: actor.activeCampusId, summary: `Room rent policy: ${LABELS.policy[data.policy]}`, oldValues: before ?? { policy: "CALENDAR_DAY", cutoffTime: "12:00" }, newValues: data });
      return { ok: true };
    });
  },

  // ---- charges ----
  // The admissions that stand with the room rent charged so far.
  async overview(actor) {
    await requirePermission(actor, "IP.ROOMRENT.VIEW");
    return { admissions: await roomRentRepository.listStandingWithRent(actor.activeCampusId), canRun: hasPermission(actor, "IP.ROOMRENT.ADD") };
  },

  // One admission: its charges with the totals, its add-ons, and what the user may do.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.ROOMRENT.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [charges, addons, basis] = await Promise.all([roomRentRepository.listCharges(admission.id), roomRentRepository.listAddons(admission.id), roomRentRepository.getBasis(admission.id)]);
    const active = charges.filter((c) => c.status === "ACTIVE");
    const sum = (key) => fromPaise(active.reduce((t, c) => t + toPaise(c[key]), 0));
    const standing = admission.status === "ADMITTED";
    return {
      admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status, insuranceType: admission.insuranceType },
      charges,
      addons,
      basis,
      totals: { gross: sum("amount"), discount: sum("discountAmount"), net: sum("netAmount") },
      rights: { generate: standing && hasPermission(actor, "IP.ROOMRENT.ADD"), discount: hasPermission(actor, "IP.ROOMRENT.EDIT"), cancel: hasPermission(actor, "IP.ROOMRENT.CANCEL.ADD") },
      today: todayInClinic(),
    };
  },

  // For the discharge, inside its transaction: the rent up to now, so the final bill holds all of it. A period with no tariff in force stops the discharge.
  async finalizeInTransaction(actor, conn, admissionId) {
    const admission = await loadAdmission(actor, admissionId);
    const result = await generate(actor, conn, admission);
    if (result.missing.length > 0) throw errors.validation(`Room rent cannot be finished: no tariff is in force for ${result.missing.length} day${result.missing.length === 1 ? "" : "s"} (for example ${result.missing[0].item} on ${result.missing[0].date}). Add the tariff first.`);
    return result;
  },

  // Works out the rent of one admission up to now (nothing is charged twice).
  async generateFor(actor, admissionId) {
    await requirePermission(actor, "IP.ROOMRENT.ADD");
    const admission = await loadAdmission(actor, admissionId);
    return withTransaction((conn) => generate(actor, conn, admission));
  },

  // Works out the rent of every admission that stands, each in its own transaction (one with a problem does not stop the others).
  async generateAll(actor) {
    await requirePermission(actor, "IP.ROOMRENT.ADD");
    const standing = await roomRentRepository.listStandingWithRent(actor.activeCampusId);
    let added = 0;
    const problems = [];
    for (const row of standing) {
      try {
        const admission = await loadAdmission(actor, row.id);
        const result = await withTransaction((conn) => generate(actor, conn, admission));
        added += result.added;
        if (result.missing.length) problems.push({ ipNo: row.ipNo, missing: result.missing.length });
      } catch (error) {
        problems.push({ ipNo: row.ipNo, error: error?.message ?? "failed" });
      }
    }
    return { admissions: standing.length, added, problems };
  },

  async addAddon(actor, input) {
    await requirePermission(actor, "IP.ROOMRENT.ADD");
    const data = addonSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (admission.status !== "ADMITTED") throw errors.validation("An add-on can only be added to an admission that stands.");
    if (data.fromDate < admission.admittedAt.slice(0, 10)) throw errors.validation("The add-on cannot start before the admission.");
    if (data.fromDate > todayInClinic()) throw errors.validation("The add-on cannot start in the future.");
    return withTransaction(async (conn) => {
      const id = await roomRentRepository.insertAddon({ campusId: actor.activeCampusId, admissionId: admission.id, code: data.code, fromDate: data.fromDate, createdBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "ROOM_ADDON_ADDED", entityType: "ip_room_addons", entityId: id, summary: `${LABELS.addon[data.code]} added to ${admission.ipNo}`, newValues: { admissionId: admission.id, code: data.code, fromDate: data.fromDate } });
      return { id };
    });
  },

  // Stops an add-on: today is the last day charged.
  async stopAddon(actor, admissionId, addonId) {
    await requirePermission(actor, "IP.ROOMRENT.ADD");
    const admission = await loadAdmission(actor, admissionId);
    return withTransaction(async (conn) => {
      if (!(await roomRentRepository.stopAddon(Number(addonId), admission.id, todayInClinic(), conn))) throw errors.conflict("That add-on is not on any more.");
      await audit(actor, conn, { eventType: "ROOM_ADDON_STOPPED", entityType: "ip_room_addons", entityId: Number(addonId), summary: `Add-on stopped on ${admission.ipNo}`, newValues: { admissionId: admission.id } });
      return { id: Number(addonId) };
    });
  },

  // Cancels a charge line (with a reason). The period stays charged-and-cancelled: it is not worked out again.
  async cancelCharge(actor, chargeId, input) {
    await requirePermission(actor, "IP.ROOMRENT.CANCEL.ADD");
    const data = cancelChargeSchema.parse(input);
    return withTransaction(async (conn) => {
      const charge = await roomRentRepository.getChargeForUpdate(Number(chargeId), conn);
      if (!charge || charge.campusId !== Number(actor.activeCampusId)) throw errors.validation("Charge not found.");
      if (!(await roomRentRepository.cancelCharge(charge.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.validation("This charge is already cancelled.");
      await audit(actor, conn, { eventType: "ROOM_CHARGE_CANCELLED", entityId: charge.id, summary: `Room rent line of ${charge.chargeDate} cancelled`, newValues: { admissionId: charge.admissionId, amount: charge.netAmount, reason: data.reason } });
      return { admissionId: charge.admissionId };
    });
  },

  // A discount on a charge line (a percentage or an amount, with a reason). It replaces an earlier discount on the same line.
  async discountCharge(actor, chargeId, input) {
    await requirePermission(actor, "IP.ROOMRENT.EDIT");
    const data = discountSchema.parse(input);
    return withTransaction(async (conn) => {
      const charge = await roomRentRepository.getChargeForUpdate(Number(chargeId), conn);
      if (!charge || charge.campusId !== Number(actor.activeCampusId)) throw errors.validation("Charge not found.");
      if (charge.status !== "ACTIVE") throw errors.validation("A cancelled line cannot be discounted.");
      const discount = discountOf(charge.amount, data);
      if (discount === null) throw errors.validation("The discount is more than the charge.");
      const net = fromPaise(toPaise(charge.amount) - toPaise(discount));
      if (!(await roomRentRepository.setDiscount(charge.id, { discountAmount: discount, reason: data.reason, netAmount: net }, conn))) throw errors.validation("This charge is not open any more.");
      await audit(actor, conn, { eventType: "ROOM_CHARGE_DISCOUNTED", entityId: charge.id, summary: `Discount on the room rent line of ${charge.chargeDate}`, oldValues: { discountAmount: charge.discountAmount }, newValues: { admissionId: charge.admissionId, discountAmount: discount, reason: data.reason } });
      return { admissionId: charge.admissionId };
    });
  },
};
