import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import * as ipRoomTypeRepository from "@/features/ip-room-type/repositories/ipRoomTypeRepository";
import * as roomRentRepository from "@/features/ip-room-rent/repositories/roomRentRepository";
import { ITEM_LABELS, LABELS } from "@/features/ip-room-rent/constants/room-rent-constants";
import { addonDays, amountOf, baseKey, chargePeriods, discountOf, fromPaise, headAmount, headKey, rentDetails, repricePlan, resolveHeadRate, resolveRate, toPaise } from "@/features/ip-room-rent/rules/rent-rules";
import { addonSchema, cancelChargeSchema, editRateSchema, discountSchema, policySchema, tariffSchema } from "@/features/ip-room-rent/validations/room-rent-validation";

// The one owner of room rates, the room rent policy, add-ons and room rent charges. The rent of an admission is worked out from its bed allocations, the
// policy it started under and the rates in force on each day, and written as one line per period and charge head (a head is a procedure category; the room
// rent head is always charged, another head only when the room type has a rate for it); a period already charged (even a cancelled line) is never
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
const headRows = (rows) => rows.map((r) => ({ id: r.id, roomTypeId: r.roomTypeId, categoryId: r.categoryId, bedId: r.bedId, payer: r.payer, dayRate: r.dayRate, hourlyRate: r.hourlyRate, effectiveFrom: r.effectiveFrom }));

// Works out and writes what the admission has earned so far. Returns { added, missing } where `missing` lists the periods that have no rate in force for the
// room rent head (a head other than room rent with no rate is simply not charged).
// Everything the rent of an admission is worked out from, for the stays given (null = the stays on record): the periods earned by now, the rates, the policy
// and the keys already used. `write` false reads only (a preview): the policy of the admission is not recorded then.
async function rentContext(actor, conn, admission, now, givenStays, { write = true } = {}) {
  if (admission.status !== "ADMITTED") throw errors.validation("Room rent is only worked out for an admission that stands.");
  const [stayData, tariffs, rates, addons, keys, roomRentHead] = await Promise.all([
    givenStays ? { stays: givenStays } : ipBedService.forAdmission(admission.id),
    roomRentRepository.listTariffs(actor.activeCampusId, conn),
    roomRentRepository.listRoomTypeRates(actor.activeCampusId, conn),
    roomRentRepository.listAddons(admission.id, conn),
    roomRentRepository.listChargeKeys(admission.id, conn),
    roomRentRepository.getRoomRentCategoryId(actor.activeCampusId, conn),
  ]);
  const rows = rowsForRules(tariffs);
  const rateRows = headRows(rates);
  const today = todayInClinic(now);

  // The policy the admission started under: taken from the setting at the first generation and kept.
  let basis = await roomRentRepository.getBasis(admission.id, conn);
  if (!basis && stayData.stays.length > 0) {
    basis = (await roomRentRepository.getSettings(actor.activeCampusId, conn)) ?? { policy: "CALENDAR_DAY", cutoffTime: "12:00" };
    if (write) await roomRentRepository.insertBasis(admission.id, basis, conn);
  }

  // A stay's "category" is its room type id from here on (the period rules carry it through unchanged).
  const stays = stayData.stays.map((s) => ({ bedId: s.bedId, category: s.roomTypeId, start: s.allocatedAt, end: s.releasedAt, label: `${s.roomName} bed ${s.bedNo}` }));
  const labelOfBed = new Map(stays.map((s) => [s.bedId, s.label]));
  const typeOf = new Map(stayData.stays.map((s) => [s.roomTypeId, { code: s.category, name: s.roomTypeName }]));
  const headName = new Map(rates.map((r) => [r.categoryId, r.categoryName]));
  const periods = basis ? chargePeriods(stays, now, basis) : [];
  if (periods.length > 0 && roomRentHead === null) throw errors.validation("The room rent head is not set for this campus. Set it before room rent is worked out.");
  const headsOf = (roomTypeId) => [...new Set([roomRentHead, ...rateRows.filter((r) => r.roomTypeId === roomTypeId).map((r) => r.categoryId)])];

  const wanted = [
    ...periods.flatMap((p) =>
      headsOf(p.category).map((head) => ({
        ...p,
        kind: "ROOM",
        head,
        roomTypeId: p.category,
        key: headKey(p.key, head, head === roomRentHead),
        itemCode: typeOf.get(p.category).code,
        description: `${typeOf.get(p.category).name} · ${headName.get(head) ?? "Room rent"} · ${labelOfBed.get(p.bedId) ?? ""}`.trim(),
      })),
    ),
    ...addons.flatMap((a) => addonDays({ code: a.code, fromDate: a.fromDate, toDate: a.toDate }, today).map((d) => ({ ...d, kind: "ADDON", itemCode: a.code, bedId: null, fraction: 1, description: LABELS.addon[a.code] ?? a.code }))),
  ];

  return { wanted, rateRows, rows, keys, basis, roomRentHead, typeOf };
}

// The line of a room period at the rate in force that day. { line } when it can be charged, { line: null, missing: true } when the room rent head has no rate
// (the day cannot be charged), { line: null, missing: false } when a head other than room rent is not charged (no rate, or nothing to charge).
function priceRoomPeriod(p, { rateRows, admission, basis, roomRentHead }) {
  const rate = resolveHeadRate(rateRows, { roomTypeId: p.roomTypeId, categoryId: p.head, bedId: p.bedId, payer: admission.insuranceType, onDate: p.chargeDate });
  if (!rate) return { line: null, missing: p.head === roomRentHead };
  const amount = headAmount(rate, p.fraction, { partDay: basis?.policy === "PARTIAL_DAY" && p.fraction < 1 });
  if (amount === "0.00" && p.head !== roomRentHead) return { line: null, missing: false };
  return { line: { roomTypeId: p.roomTypeId, categoryId: p.head, rate: rate.dayRate, amount, rateId: rate.id }, missing: false };
}

// Writes (or, with write false, only counts) the periods of the context that have no line yet. Returns { added, missing }.
async function fillMissing(actor, conn, admission, ctx, { write = true } = {}) {
  const { wanted, rateRows, rows, keys, basis, roomRentHead, typeOf } = ctx;
  let added = 0;
  const missing = [];
  for (const p of wanted) {
    if (keys.has(p.key)) continue;
    let line;
    if (p.kind === "ROOM") {
      const priced = priceRoomPeriod(p, { rateRows, admission, basis, roomRentHead });
      if (!priced.line) {
        if (priced.missing) missing.push({ date: p.chargeDate, item: `${typeOf.get(p.roomTypeId).name} · room rent` });
        continue;
      }
      line = priced.line;
    } else {
      const tariff = resolveRate(rows, { itemCode: p.itemCode, bedId: null, payer: admission.insuranceType, onDate: p.chargeDate });
      if (!tariff) {
        missing.push({ date: p.chargeDate, item: ITEM_LABELS[p.itemCode] ?? p.itemCode });
        continue;
      }
      line = { rate: tariff.rate, amount: amountOf(tariff.rate, p.fraction), tariffId: tariff.id };
    }
    if (!write) {
      added += 1;
      continue;
    }
    const ok = await roomRentRepository.insertCharge({ campusId: actor.activeCampusId, admissionId: admission.id, periodKey: p.key, chargeDate: p.chargeDate, kind: p.kind, itemCode: p.itemCode, bedId: p.bedId, description: p.description.slice(0, 120), fraction: p.fraction, createdBy: actor.id, ...line }, conn);
    if (ok) {
      added += 1;
      keys.add(p.key);
    }
  }
  return { added, missing };
}

async function generate(actor, conn, admission, now = new Date()) {
  const ctx = await rentContext(actor, conn, admission, now, null);
  const { added, missing } = await fillMissing(actor, conn, admission, ctx);
  if (added > 0) await audit(actor, conn, { eventType: "ROOM_RENT_GENERATED", entityId: admission.id, entityType: "ip_admissions", summary: `Room rent of ${admission.ipNo}: ${added} line${added === 1 ? "" : "s"} added`, newValues: { admissionId: admission.id, added, policy: ctx.basis?.policy ?? null } });
  return { added, missing };
}

const REPRICE_REASON = "Room shift";

// The rent of a stay that has changed (a room shift), from a date on: the lines of periods whose bed, room type or part of the day is no longer what they were
// charged for are cancelled and replaced, then whatever is missing is charged. `stays` are the stays as they now are (the caller's, which may not be committed
// yet). With write false nothing is written and the same figures are returned (the preview). Returns { replaced, missing, added }.
async function reprice(actor, conn, admission, stays, fromDate, { write }) {
  const ctx = await rentContext(actor, conn, admission, new Date(), stays, { write });
  const lines = await roomRentRepository.listActiveRoomLines(admission.id, fromDate, conn);
  const plan = repricePlan({ wanted: ctx.wanted.filter((p) => p.kind === "ROOM" && p.chargeDate >= fromDate), lines });
  const items = plan.replace.map(({ line, wanted }) => ({ line, wanted, priced: wanted ? priceRoomPeriod(wanted, { rateRows: ctx.rateRows, admission, basis: ctx.basis, roomRentHead: ctx.roomRentHead }) : { line: null, missing: false } }));
  const missing = items.filter((i) => i.priced.missing).map((i) => ({ date: i.wanted.chargeDate, item: `${ctx.typeOf.get(i.wanted.roomTypeId).name} · room rent` }));
  const replaced = items.map((i) => ({ chargeDate: i.line.chargeDate, oldDescription: i.line.description, oldAmount: i.line.netAmount, discount: i.line.discountAmount, newDescription: i.wanted?.description ?? null, newAmount: i.priced.line?.amount ?? null }));

  if (!write) {
    const filled = await fillMissing(actor, conn, admission, ctx, { write: false });
    return { replaced, missing: [...missing, ...filled.missing], added: filled.added };
  }
  const refuse = (list) => errors.validation(`The rent cannot be repriced: no rate is in force for ${list.length} day${list.length === 1 ? "" : "s"} (for example ${list[0].item} on ${list[0].date}). Add the rate first.`);
  if (missing.length > 0) throw refuse(missing);
  for (const { line, wanted, priced } of items) {
    if (!(await roomRentRepository.cancelCharge(line.id, { userId: actor.id, reason: REPRICE_REASON }, conn))) throw errors.conflict("A rent line was just changed by someone else. Refresh and try again.");
    if (!priced.line) continue;
    const base = baseKey(line.periodKey);
    let n = 1;
    while (ctx.keys.has(`${base}~${n}`)) n += 1;
    const periodKey = `${base}~${n}`;
    const ok = await roomRentRepository.insertCharge({ campusId: actor.activeCampusId, admissionId: admission.id, periodKey, chargeDate: wanted.chargeDate, kind: "ROOM", itemCode: wanted.itemCode, bedId: wanted.bedId, description: wanted.description.slice(0, 120), fraction: wanted.fraction, createdBy: actor.id, ...priced.line }, conn);
    if (!ok) throw errors.conflict("A rent line was just added by someone else. Refresh and try again.");
    ctx.keys.add(periodKey);
  }
  const filled = await fillMissing(actor, conn, admission, ctx);
  if (filled.missing.length > 0) throw refuse(filled.missing);
  const sum = (list, key) => list.reduce((t, r) => t + (r[key] == null ? 0 : toPaise(r[key])), 0);
  await audit(actor, conn, { eventType: "ROOM_RENT_REPRICED", entityId: admission.id, entityType: "ip_admissions", summary: `Room rent of ${admission.ipNo} repriced from ${fromDate}: ${replaced.length} line${replaced.length === 1 ? "" : "s"} replaced`, newValues: { admissionId: admission.id, fromDate, replaced: replaced.length, added: filled.added, was: fromPaise(sum(replaced, "oldAmount")), now: fromPaise(sum(replaced, "newAmount")), reason: REPRICE_REASON } });
  return { replaced, missing: [], added: filled.added };
}

export const roomRentService = {
  // ---- rates and policy ----
  // The rates of the room types by head (and of the add-ons), as one list with a key per item (a room type and a head, or an add-on).
  async tariff(actor) {
    await requirePermission(actor, "IP.RENTTARIFF.VIEW");
    const canAdd = hasPermission(actor, "IP.RENTTARIFF.ADD");
    const [rates, addonRows, beds, roomTypes, heads] = await Promise.all([
      roomRentRepository.listRoomTypeRates(actor.activeCampusId),
      roomRentRepository.listTariffs(actor.activeCampusId),
      canAdd ? roomRentRepository.listBedChoices(actor.activeCampusId) : [],
      canAdd ? ipRoomTypeRepository.listActive(actor.activeCampusId) : [],
      canAdd ? ipRoomTypeRepository.listCategories(actor.activeCampusId) : [],
    ]);
    const rows = [
      ...rates.map((r) => ({ id: r.id, kind: "ROOM", itemCode: `R${r.roomTypeId}:${r.categoryId}`, itemLabel: `${r.roomTypeName} · ${r.categoryName}`, bedId: r.bedId, bedLabel: r.bedLabel, payer: r.payer, rate: r.dayRate, hourlyRate: r.hourlyRate, effectiveFrom: r.effectiveFrom, createdByName: r.createdByName })),
      ...addonRows.map((t) => ({ id: `A${t.id}`, kind: "ADDON", itemCode: t.itemCode, itemLabel: ITEM_LABELS[t.itemCode] ?? t.itemCode, bedId: null, bedLabel: null, payer: t.payer, rate: t.rate, hourlyRate: null, effectiveFrom: t.effectiveFrom, createdByName: t.createdByName ?? null })),
    ];
    return { rows, beds, roomTypes: roomTypes.map((t) => ({ id: t.id, name: t.name })), heads, today: todayInClinic(), canAdd };
  },

  // A new rate from a date (a row is never changed: a rate change is a new row): of a head of a room type (for a payer, or for one bed of that type), or of an add-on.
  async addTariff(actor, input) {
    await requirePermission(actor, "IP.RENTTARIFF.ADD");
    const data = tariffSchema.parse(input);
    try {
      return await withTransaction(async (conn) => {
        if (data.kind === "ADDON") {
          const id = await roomRentRepository.insertTariff({ itemCode: data.addonCode, bedId: null, payer: data.payer, rate: data.dayRate, effectiveFrom: data.effectiveFrom, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
          await audit(actor, conn, { eventType: "ROOM_TARIFF_ADDED", entityType: "room_tariffs", entityId: id, summary: `Rate for ${ITEM_LABELS[data.addonCode]} from ${data.effectiveFrom}`, newValues: { itemCode: data.addonCode, payer: data.payer, rate: data.dayRate, effectiveFrom: data.effectiveFrom } });
          return { id };
        }
        const roomType = await ipRoomTypeRepository.getRoomType(data.roomTypeId, conn);
        if (!roomType || roomType.campusId !== Number(actor.activeCampusId) || !roomType.isActive) throw errors.validation("Choose an active room type.");
        const valid = await ipRoomTypeRepository.activeCategoryIds(actor.activeCampusId, [data.categoryId], conn);
        if (valid.length !== 1) throw errors.validation("Choose an active procedure category of this campus as the charge head.");
        if (data.bedId !== null) {
          const bed = await roomRentRepository.getBedOfCampus(actor.activeCampusId, data.bedId, conn);
          if (!bed || bed.roomTypeId !== roomType.id) throw errors.validation("Choose a bed of that room type.");
        }
        const id = await roomRentRepository.insertRoomTypeRate({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, { eventType: "ROOM_TARIFF_ADDED", entityType: "room_type_rates", entityId: id, summary: `Rate for ${roomType.name} from ${data.effectiveFrom}`, newValues: { roomTypeId: roomType.id, categoryId: data.categoryId, bedId: data.bedId, payer: data.payer, dayRate: data.dayRate, hourlyRate: data.hourlyRate, effectiveFrom: data.effectiveFrom } });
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
    const [charges, addons, basis, stayData] = await Promise.all([roomRentRepository.listCharges(admission.id), roomRentRepository.listAddons(admission.id), roomRentRepository.getBasis(admission.id), ipBedService.forAdmission(admission.id)]);
    const active = charges.filter((c) => c.status === "ACTIVE");
    const sum = (key) => fromPaise(active.reduce((t, c) => t + toPaise(c[key]), 0));
    const standing = admission.status === "ADMITTED";
    return {
      admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status, insuranceType: admission.insuranceType },
      charges,
      details: rentDetails(stayData.stays.map((s) => ({ bedId: s.bedId, label: `${s.roomName} bed ${s.bedNo}`, roomTypeName: s.roomTypeName, allocatedAt: s.allocatedAt, releasedAt: s.releasedAt })), charges),
      addons,
      basis,
      totals: { gross: sum("amount"), discount: sum("discountAmount"), net: sum("netAmount") },
      rights: { generate: standing && hasPermission(actor, "IP.ROOMRENT.ADD"), discount: hasPermission(actor, "IP.ROOMRENT.EDIT"), cancel: hasPermission(actor, "IP.ROOMRENT.CANCEL.ADD"), editRate: standing && hasPermission(actor, "IP.ROOMRENT.ADD") && hasPermission(actor, "IP.ROOMRENT.CANCEL.ADD") },
      today: todayInClinic(),
    };
  },

  // For the discharge, inside its transaction: the rent up to now, so the final bill holds all of it. A period with no tariff in force stops the discharge.
  async finalizeInTransaction(actor, conn, admissionId, asOf = new Date()) {
    const admission = await loadAdmission(actor, admissionId);
    const result = await generate(actor, conn, admission, asOf);
    if (result.missing.length > 0) throw errors.validation(`Room rent cannot be finished: no tariff is in force for ${result.missing.length} day${result.missing.length === 1 ? "" : "s"} (for example ${result.missing[0].item} on ${result.missing[0].date}). Add the tariff first.`);
    return result;
  },

  // For the room shift service, inside its transaction (it has checked its own rights): reprices the rent from a clinic date for the stays given. Writes nothing
  // and returns the refusal when a rate is missing for the new room.
  async repriceInTransaction(actor, conn, admissionId, { stays, fromDate }) {
    const admission = await loadAdmission(actor, admissionId);
    return reprice(actor, conn, admission, stays, fromDate, { write: true });
  },

  // For the room shift screen (the caller has checked its own right): the day rate of the room rent head on a date for each bed given ([{ id, roomTypeId }]),
  // for a payer: { [bedId]: "1000.00" | null }.
  async dayRates(actor, { beds, payer, onDate }) {
    const [rates, head] = await Promise.all([roomRentRepository.listRoomTypeRates(actor.activeCampusId), roomRentRepository.getRoomRentCategoryId(actor.activeCampusId)]);
    const rows = headRows(rates);
    return Object.fromEntries(beds.map((b) => [b.id, resolveHeadRate(rows, { roomTypeId: b.roomTypeId, categoryId: head, bedId: b.id, payer, onDate })?.dayRate ?? null]));
  },

  // For the room shift screen (the caller has checked its own right): what repricing would do, without writing anything.
  async previewReprice(actor, admissionId, { stays, fromDate }) {
    const admission = await loadAdmission(actor, admissionId);
    return reprice(actor, undefined, admission, stays, fromDate, { write: false });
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

  // Another day rate for one line. Lines are never changed: the old one is cancelled and a replacement of the same period is added (its key with "~<n>", so
  // the period is still not charged twice). It needs both the charge and the cancel right. A discount on the line is carried over.
  async editRate(actor, chargeId, input) {
    await requirePermission(actor, "IP.ROOMRENT.ADD");
    await requirePermission(actor, "IP.ROOMRENT.CANCEL.ADD");
    const data = editRateSchema.parse(input);
    return withTransaction(async (conn) => {
      const charge = await roomRentRepository.getChargeForUpdate(Number(chargeId), conn);
      if (!charge || charge.campusId !== Number(actor.activeCampusId)) throw errors.validation("Charge not found.");
      if (charge.status !== "ACTIVE") throw errors.validation("A cancelled line cannot be edited.");
      const admission = await loadAdmission(actor, charge.admissionId);
      if (admission.status !== "ADMITTED") throw errors.validation("The rate can only be changed while the admission stands.");
      const amount = amountOf(data.rate, charge.fraction);
      if (toPaise(charge.discountAmount) > toPaise(amount)) throw errors.validation("The discount on this line is more than the new charge. Change the discount first.");
      const keys = await roomRentRepository.listChargeKeys(admission.id, conn);
      const key = baseKey(charge.periodKey);
      let n = 1;
      while (keys.has(`${key}~${n}`)) n += 1;
      if (!(await roomRentRepository.cancelCharge(charge.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.conflict("This line was just changed by someone else. Refresh and try again.");
      const periodKey = `${key}~${n}`;
      const added = await roomRentRepository.insertCharge({ campusId: actor.activeCampusId, admissionId: admission.id, periodKey, chargeDate: charge.chargeDate, kind: charge.kind, itemCode: charge.itemCode, roomTypeId: charge.roomTypeId, categoryId: charge.categoryId, bedId: charge.bedId, description: charge.description, fraction: charge.fraction, rate: data.rate, amount, tariffId: charge.tariffId, rateId: charge.rateId, createdBy: actor.id }, conn);
      if (!added) throw errors.conflict("A rent line was just added by someone else. Refresh and try again.");
      const net = fromPaise(toPaise(amount) - toPaise(charge.discountAmount));
      if (toPaise(charge.discountAmount) > 0) {
        const line = (await roomRentRepository.listCharges(admission.id, conn)).find((c) => c.periodKey === periodKey);
        await roomRentRepository.setDiscount(line.id, { discountAmount: charge.discountAmount, reason: charge.discountReason, netAmount: net }, conn);
      }
      await audit(actor, conn, { eventType: "ROOM_CHARGE_RATE_CHANGED", entityId: charge.id, summary: `Rate of the room rent line of ${charge.chargeDate} changed`, oldValues: { rate: charge.rate, amount: charge.amount }, newValues: { admissionId: admission.id, rate: data.rate, amount, reason: data.reason } });
      return { admissionId: admission.id };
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
