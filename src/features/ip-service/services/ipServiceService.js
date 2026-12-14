import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { fromPaise, rateInRange, toPaise } from "@/features/billing/rules/bill-rules";
import { pageInfo } from "@/lib/pagination";
import { discountOf } from "@/features/ip-room-rent/rules/rent-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import { batchTotals, rowLine, rowTime } from "@/features/ip-service/rules/service-batch-rules";
import { DIRECT_FEES, DIRECT_LINE } from "@/features/ip-visit/constants/visit-constants";
import { SURGERY_CHARGES, SURGERY_GROUP } from "@/features/ip-surgery/constants/surgery-constants";
import * as surgeryRepository from "@/features/ip-surgery/repositories/surgeryRepository";
import { enterSurgerySchema } from "@/features/ip-surgery/validations/surgery-validation";
import { clinicDate } from "@/features/ip-visit/rules/visit-rules";
import { visitSchema } from "@/features/ip-visit/validations/visit-validation";
import { batchSchema, cancelSchema, discountSchema, entrySchema, orderSchema, } from "@/features/ip-service/validations/service-validation";
import { chargeable } from "@/features/ip-discharge-entry/services/chargeable";

// The one owner of IP service orders and service entries. A service is ordered by a doctor or a department and entered when it is performed (or entered
// directly, when the hospital allows that); the entry is the charge IP billing reads. Rates follow the Procedure master: a line's rate stays between the
// procedure's lowest and highest, and the amount is worked out here. Nothing is edited or deleted: a discount and a cancellation carry their reason.
// Order inside every write: permission -> validate -> business rules -> one transaction (rows + audit).

const notFound = (message = "Admission not found.", code = "ADMISSION_NOT_FOUND") => new AppError(message, { code, status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_service_entries", ...entry }, conn);
}

async function loadAdmission(actor, id) {
  const admission = await ipServiceRepository.getAdmissionForService(id);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

const toDatetime = (instant) => instant.toISOString().replace("T", " ").slice(0, 23);

// The procedure as it is today: active, of this campus.
async function loadProcedure(actor, procedureId, conn) {
  const [procedure] = await procedureRepository.getProceduresForBill(actor.activeCampusId, [procedureId], conn);
  if (!procedure) throw errors.validation("That service was not found.");
  if (!procedure.isActive) throw errors.validation(`${procedure.name} is no longer in use.`);
  return procedure;
}

// Checks and writes ONE service line inside the caller's transaction: the procedure as it is today, the rate inside its limits, the order it fulfils (moved to
// PERFORMED, refused when someone else just handled it), the amount (and a discount given at entry), the line and its audit. Used by the single entry (perform)
// and by every row of the grid (enterBatch), so the rules live here only.
//   row: the parsed line   ctx: { performedAt: Date, batchId?: number, discount?: { amount, reason } }
async function performIn(actor, conn, admission, row, { performedAt, batchId = null, discount = null }) {
  const procedure = await loadProcedure(actor, row.procedureId, conn);
  if (!rateInRange(row.rate, procedure.minAmount, procedure.maxAmount)) throw errors.validation(`${procedure.name}: the rate must be between ${formatRupees(procedure.minAmount)} and ${formatRupees(procedure.maxAmount)}.`);
  if (row.orderId !== null) {
    const order = await ipServiceRepository.getOrderForUpdate(row.orderId, conn);
    if (!order || order.campusId !== Number(actor.activeCampusId) || order.admissionId !== admission.id) throw errors.validation("That order is not this admission's.");
    if (order.procedureId !== procedure.id) throw errors.validation("The service does not match the order.");
    if (!(await ipServiceRepository.moveOrder(order.id, "ORDERED", "PERFORMED", {}, conn))) throw errors.conflict("That order was just handled by someone else.");
  }
  const amount = fromPaise(toPaise(row.rate) * row.quantity);
  const discountAmount = discount?.amount ?? "0.00";
  const netAmount = fromPaise(toPaise(amount) - toPaise(discountAmount));
  const id = await ipServiceRepository.insertEntry(
    { campusId: actor.activeCampusId, admissionId: admission.id, orderId: row.orderId, batchId, performedAt: toDatetime(performedAt), procedureId: procedure.id, procedureCode: procedure.code, procedureName: procedure.name, groupName: procedure.groupName, categoryName: procedure.categoryName, departmentId: row.departmentId, doctorId: row.doctorId, quantity: row.quantity, rate: row.rate, amount, discountAmount, discountReason: discount?.reason ?? null, netAmount, performedBy: row.performedBy ?? null, remarks: row.remarks ?? null, createdBy: actor.id },
    conn,
  );
  await audit(actor, conn, { eventType: "IP_SERVICE_ENTERED", entityId: id, summary: `Service ${procedure.code} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, orderId: row.orderId, batchId, procedureId: procedure.id, quantity: row.quantity, amount, discountAmount } });
  return { id, amount, discountAmount, netAmount, procedureCode: procedure.code };
}

// A refusal of a grid row says which row it is ("Row 3: ...") and keeps the status and code of the refusal.
const rowError = (index, error) => (error instanceof AppError ? new AppError(`Row ${index + 1}: ${error.message}`, { code: error.code, status: error.status }) : error);


// The line of a consultation charge: no procedure, no rate limits; the amount is the one typed.
async function directFeeIn(actor, conn, admission, data, { performedAt, batchId, discount }) {
  const fee = DIRECT_FEES[data.directFee];
  const amount = data.rate;
  const discountAmount = discount?.amount ?? "0.00";
  const netAmount = fromPaise(toPaise(amount) - toPaise(discountAmount));
  const id = await ipServiceRepository.insertEntry(
    { campusId: actor.activeCampusId, admissionId: admission.id, orderId: null, batchId, performedAt: toDatetime(performedAt), procedureId: null, procedureCode: DIRECT_LINE.code, procedureName: fee.name, groupName: DIRECT_LINE.group, categoryName: DIRECT_LINE.category, departmentId: null, doctorId: data.doctorId, quantity: 1, rate: data.rate, amount, discountAmount, discountReason: discount?.reason ?? null, netAmount, performedBy: null, remarks: null, createdBy: actor.id },
    conn,
  );
  await audit(actor, conn, { eventType: "IP_SERVICE_ENTERED", entityId: id, summary: `Service ${DIRECT_LINE.code} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, batchId, procedureId: null, quantity: 1, amount, discountAmount } });
  return { id, amount, discountAmount, netAmount };
}

// Cancels a locked line (with its reason) and sets the order it fulfilled, if any, waiting again.
async function cancelIn(actor, conn, entry, reason) {
  if (!(await ipServiceRepository.cancelEntry(entry.id, { userId: actor.id, reason }, conn))) throw errors.validation("This line is already cancelled.");
  if (entry.orderId !== null) await ipServiceRepository.moveOrder(entry.orderId, "PERFORMED", "ORDERED", {}, conn);
  await audit(actor, conn, { eventType: "IP_SERVICE_CANCELLED", entityId: entry.id, summary: `Service line ${entry.procedureCode} cancelled`, newValues: { admissionId: entry.admissionId, amount: entry.netAmount, reason, orderReopened: entry.orderId !== null } });
  return { admissionId: entry.admissionId };
}

const LIST_PAGE_SIZE = 25;
const LIST_MAX_DAYS = 31;
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

// Cancels the standing lines of one numbered entry, inside the caller's transaction (used by Delete and by Edit). Refused for a doctor visit (Visit entry
// owns it) and for an entry that is already cancelled. Returns the lines as they stood.
async function cancelBatchIn(actor, conn, admission, batchId, reason) {
  const batch = await ipServiceRepository.getBatch(batchId, conn);
  if (!batch || batch.campusId !== Number(actor.activeCampusId) || batch.admissionId !== admission.id) throw errors.validation("Service entry not found.");
  const lines = (await ipServiceRepository.listEntriesOfBatch(batch.id, conn)).filter((l) => l.status === "ACTIVE");
  if (lines.length === 0) throw errors.validation("This entry is already cancelled.");
  for (const line of lines) {
    if (line.surgeryId) throw errors.validation("This entry is a surgery: cancel it on Surgery entry.");
    if (line.procedureId === null || (await ipServiceRepository.isVisitProcedure(actor.activeCampusId, line.procedureId, conn))) throw errors.validation("This entry is a doctor visit: change it on Visit entry.");
    const locked = await ipServiceRepository.getEntryForUpdate(line.id, conn);
    await cancelIn(actor, conn, locked, reason);
  }
  return { batch, lines };
}

export const ipServiceService = {
  // The numbered entries by date (clinic days, at most 31), paged. A bad or missing date means today.
  async entries(actor, { from, to, page } = {}) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const today = todayInClinic();
    let end = isDay(to) ? to : today;
    let start = isDay(from) ? from : end;
    if (start > end) [start, end] = [end, start];
    const earliest = new Date(Date.parse(end) - (LIST_MAX_DAYS - 1) * 86400000).toISOString().slice(0, 10);
    if (start < earliest) start = earliest;
    const total = await ipServiceRepository.countEntryBatches(actor.activeCampusId, { from: start, to: end });
    const info = pageInfo({ page: Number(page) || 1, pageSize: LIST_PAGE_SIZE, total });
    const rows = await ipServiceRepository.listEntryBatches(actor.activeCampusId, { from: start, to: end, limit: LIST_PAGE_SIZE, offset: (info.page - 1) * LIST_PAGE_SIZE });
    const canCancel = hasPermission(actor, "IP.SERVICE.CANCEL.ADD");
    return { rows, total, page: info.page, pageSize: LIST_PAGE_SIZE, from: start, to: end, today, rights: { add: hasPermission(actor, "IP.SERVICE.ADD"), edit: canCancel && hasPermission(actor, "IP.SERVICE.ADD"), cancel: canCancel } };
  },

  // The Edit dialog of the list: the entry's lines and what the grid needs to change them.
  async entryForEdit(actor, batchId) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    await requirePermission(actor, "IP.SERVICE.ADD");
    const header = await ipServiceRepository.getBatch(Number(batchId));
    if (!header || header.campusId !== Number(actor.activeCampusId)) throw errors.validation("Service entry not found.");
    const data = await this.forAdmission(actor, header.admissionId);
    if (!data.rights.perform) throw errors.validation("The patient is no longer admitted: this entry cannot be edited.");
    const batch = data.batches.find((b) => b.id === header.id);
    if (!batch || !batch.lines.some((l) => l.status === "ACTIVE")) throw errors.validation("This entry cannot be edited: it is cancelled or too old to open.");
    const { admission, pickers, rights, consultantDoctorId, orders, today } = data;
    return { admission, pickers, rights, consultantDoctorId, orders, today, batch };
  },

  // The admission list dialog: the admissions that stand, searched.
  async searchAdmissions(actor, text) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    return ipServiceRepository.searchStanding(actor.activeCampusId, String(text ?? "").trim().slice(0, 60));
  },

  // Delete in the list: every standing line of the entry is cancelled with one reason. Nothing is removed from the record.
  async cancelBatch(actor, batchId, input) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    const header = await ipServiceRepository.getBatch(Number(batchId));
    if (!header || header.campusId !== Number(actor.activeCampusId)) throw errors.validation("Service entry not found.");
    const admission = await loadAdmission(actor, header.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("The patient is no longer admitted: this entry cannot be deleted here.");
    return withTransaction(async (conn) => {
      const { batch, lines } = await cancelBatchIn(actor, conn, admission, header.id, data.reason);
      await audit(actor, conn, { eventType: "IP_SERVICE_BATCH_CANCELLED", entityType: "ip_service_batches", entityId: batch.id, summary: `Service entry ${batch.serviceNo} cancelled for ${admission.ipNo}`, newValues: { admissionId: admission.id, serviceNo: batch.serviceNo, lines: lines.length, reason: data.reason } });
      return { admissionId: admission.id, serviceNo: batch.serviceNo };
    });
  },

  // The service entry screen: the patient number (IP no or UHID) typed at the desk -> the standing admission and everything forAdmission gives.
  // { found: false } when the number is blank or no admitted patient has it.
  async byNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase().slice(0, 30);
    if (!number) return { found: false };
    const match = await ipServiceRepository.findStandingByNumber(actor.activeCampusId, number);
    if (!match) return { found: false };
    const [data, card] = await Promise.all([ipServiceService.forAdmission(actor, match.id), ipServiceRepository.getAdmissionCard(match.id)]);
    return { found: true, patient: { name: match.patientName, uhid: match.uhid, ipNo: match.ipNo }, data, card };
  },

  // The surgery screen opened by the patient number (IP no or UHID).
  async surgeriesByNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase().slice(0, 30);
    const match = number ? await ipServiceRepository.findStandingByNumber(actor.activeCampusId, number) : null;
    if (!match) return { found: false };
    const [data, card] = await Promise.all([ipServiceService.surgeries(actor, match.id), ipServiceRepository.getAdmissionCard(match.id)]);
    return { found: true, data, card };
  },

  // One admission: its orders, its services with the totals, what the user may do, and the pickers of the forms.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [orders, entries, headers] = await Promise.all([ipServiceRepository.listOrders(admission.id), ipServiceRepository.listEntries(admission.id), ipServiceRepository.listBatches(admission.id)]);
    const standing = (await chargeable(admission));
    const canOrder = standing && hasPermission(actor, "IP.SERVICE.ORDER.ADD");
    const canPerform = standing && hasPermission(actor, "IP.SERVICE.ADD");
    const active = entries.filter((e) => e.status === "ACTIVE");
    const sum = (key) => fromPaise(active.reduce((t, e) => t + toPaise(e[key]), 0));
    const pickers = canOrder || canPerform ? await this.pickers(actor) : null;
    return {
      admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status, admittedAt: admission.admittedAt },
      consultantDoctorId: admission.consultantDoctorId,
      orders,
      entries,
      // The numbered service entries with their lines and the totals of the lines that stand, and the lines saved before numbering existed.
      batches: headers.map((h) => {
        const lines = entries.filter((e) => e.batchId === h.id).sort((a, b) => a.performedAt.localeCompare(b.performedAt) || a.id - b.id);
        return { ...h, lines, totals: batchTotals(lines.filter((l) => l.status === "ACTIVE")) };
      }),
      earlierLines: entries.filter((e) => e.batchId === null),
      totals: { gross: sum("amount"), discount: sum("discountAmount"), net: sum("netAmount") },
      rights: { order: canOrder, perform: canPerform, discount: hasPermission(actor, "IP.SERVICE.EDIT"), cancel: hasPermission(actor, "IP.SERVICE.CANCEL.ADD"), print: hasPermission(actor, "IP.SERVICE.PRINT") },
      pickers,
      today: todayInClinic(),
    };
  },

  // The services (active procedures with their rate limits), the departments and the doctors, for the forms.
  async pickers(actor) {
    const [procedures, departments, doctors] = await Promise.all([
      procedureRepository.listProcedures(actor.activeCampusId, { activeOnly: true }),
      ipServiceRepository.listDepartments(actor.activeCampusId),
      doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }),
    ]);
    return {
      procedures: procedures.map((p) => ({ id: p.id, code: p.code, name: p.name, groupName: p.groupName, rate: p.rate, minAmount: p.minAmount, maxAmount: p.maxAmount })),
      departments,
      doctors: doctors.map((d) => ({ id: d.id, name: d.fullName })),
    };
  },

  // A doctor's (or department's) request for a service. The doctor the login is linked to, when there is one, is recorded with it.
  async order(actor, input) {
    await requirePermission(actor, "IP.SERVICE.ORDER.ADD");
    const data = orderSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("A service can only be ordered for an admission that stands.");
    const procedure = await loadProcedure(actor, data.procedureId);
    const doctorId = await doctorRepository.findByUserId(actor.id);
    return withTransaction(async (conn) => {
      const id = await ipServiceRepository.insertOrder({ campusId: actor.activeCampusId, admissionId: admission.id, procedureId: procedure.id, quantity: data.quantity, remarks: data.remarks, doctorId: doctorId ?? null, orderedBy: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_SERVICE_ORDERED", entityType: "ip_service_orders", entityId: id, summary: `Service ${procedure.code} ordered for ${admission.ipNo}`, newValues: { admissionId: admission.id, procedureId: procedure.id, quantity: data.quantity } });
      return { id };
    });
  },

  async cancelOrder(actor, orderId, input) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const order = await ipServiceRepository.getOrderForUpdate(Number(orderId), conn);
      if (!order || order.campusId !== Number(actor.activeCampusId)) throw errors.validation("Order not found.");
      if (!(await ipServiceRepository.moveOrder(order.id, "ORDERED", "CANCELLED", { userId: actor.id, reason: data.reason }, conn))) throw errors.validation("Only an order that is still waiting can be cancelled.");
      await audit(actor, conn, { eventType: "IP_SERVICE_ORDER_CANCELLED", entityType: "ip_service_orders", entityId: order.id, summary: "Service order cancelled", newValues: { admissionId: order.admissionId, reason: data.reason } });
      return { admissionId: order.admissionId };
    });
  },

  // A service performed, directly or against an order. The rate must stay between the service's lowest and highest.
  async perform(actor, input) {
    await requirePermission(actor, "IP.SERVICE.ADD");
    const data = entrySchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("A service can only be entered for an admission that stands.");

    const time = rowTime({ performedDate: data.performedDate, performedTime: data.performedTime, admittedAt: admission.admittedAt });
    if (time.error) throw errors.validation(time.error);
    const performedAt = time.at;

    // The department and the doctor come from the browser: they must be active ones of this campus.
    if (data.departmentId !== null && !(await ipServiceRepository.listDepartments(actor.activeCampusId)).some((d) => d.id === data.departmentId)) throw errors.validation("Choose an active department of this campus.");
    if (data.doctorId !== null && !(await doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true })).some((d) => d.id === data.doctorId)) throw errors.validation("Choose an active doctor of this campus.");

    return withTransaction(async (conn) => {
      const done = await performIn(actor, conn, admission, data, { performedAt });
      return { id: done.id, amount: done.amount };
    });
  },

  // The grid: several services saved together under one numbered service entry (Service #). All or nothing: the number, the header, every line, the orders
  // fulfilled and the audit are one transaction, and a refused row says which row it is. A discount given in a row needs the discount right and a reason.
  async enterBatch(actor, admissionId, input) {
    await requirePermission(actor, "IP.SERVICE.ADD");
    const parsed = batchSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw errors.validation(issue.path[0] === "rows" && typeof issue.path[1] === "number" ? `Row ${issue.path[1] + 1}: ${issue.message}` : issue.message);
    }
    const data = parsed.data;
    if (data.rows.some((r) => r.discountPercent !== null)) await requirePermission(actor, "IP.SERVICE.EDIT");
    if (data.replace) await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const admission = await loadAdmission(actor, Number(admissionId));
    if (!(await chargeable(admission))) throw errors.validation("A service can only be entered for an admission that stands.");
    const [departments, doctorList] = await Promise.all([ipServiceRepository.listDepartments(actor.activeCampusId), doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true })]);
    const now = new Date();
    const entry = rowTime({ entryDate: data.entryDate, entryTime: data.entryTime, now, admittedAt: admission.admittedAt });
    if (entry.error) throw errors.validation(`Entry date: ${entry.error}`);
    const lines = data.rows.map((row, i) => {
      const fail = (message) => errors.validation(`Row ${i + 1}: ${message}`);
      if (row.departmentId !== null && !departments.some((d) => d.id === row.departmentId)) throw fail("Choose an active department of this campus.");
      if (row.doctorId !== null && !doctorList.some((d) => d.id === row.doctorId)) throw fail("Choose an active doctor of this campus.");
      const time = rowTime({ entryDate: data.entryDate, entryTime: data.entryTime, performedDate: row.performedDate, performedTime: row.performedTime, now, admittedAt: admission.admittedAt });
      if (time.error) throw fail(time.error);
      const money = rowLine({ rate: row.rate, quantity: row.quantity, discountPercent: row.discountPercent });
      return { row, performedAt: time.at, discount: row.discountPercent === null ? null : { amount: money.discountAmount, reason: row.discountReason } };
    });

    try {
      return await withTransaction(async (conn) => {
        // An edit cancels the old entry first (its orders wait again), in this same transaction: a refused row keeps the old entry as it was.
        let replaced = null;
        if (data.replace) {
          replaced = await cancelBatchIn(actor, conn, admission, data.replace.batchId, data.replace.reason);
          // A discount on the old entry is a right of its own: saving it again without that right would drop it silently.
          if (replaced.lines.some((l) => toPaise(l.discountAmount) > 0)) await requirePermission(actor, "IP.SERVICE.EDIT");
        }
        const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "IP_SERVICE" });
        const batchId = await ipServiceRepository.insertBatch({ campusId: actor.activeCampusId, admissionId: admission.id, serviceNo: formatted, entryAt: toDatetime(entry.at), requestId: data.requestId, createdBy: actor.id }, conn);
        const done = [];
        for (const [i, l] of lines.entries()) {
          try {
            done.push(await performIn(actor, conn, admission, l.row, { performedAt: l.performedAt, batchId, discount: l.discount }));
          } catch (error) {
            throw rowError(i, error);
          }
        }
        const totals = batchTotals(done.map((d) => ({ amount: d.amount, discountAmount: d.discountAmount, netAmount: d.netAmount })));
        await audit(actor, conn, { eventType: "IP_SERVICE_BATCH_ENTERED", entityType: "ip_service_batches", entityId: batchId, summary: `Service entry ${formatted} saved for ${admission.ipNo} (${done.length} line${done.length === 1 ? "" : "s"})`, newValues: { admissionId: admission.id, serviceNo: formatted, lines: done.length, net: totals.net, ...(replaced ? { replaces: replaced.batch.serviceNo, reason: data.replace.reason } : {}) } });
        return { id: batchId, serviceNo: formatted, lineIds: done.map((d) => d.id), totals };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This service entry was already saved.");
      throw error;
    }
  },

  // One numbered service entry for the slip: the header, its lines, the patient and the totals of the lines that stand. Printing is audited.
  async slip(actor, batchId) {
    await requirePermission(actor, "IP.SERVICE.PRINT");
    const id = Number(batchId);
    const batch = Number.isInteger(id) && id > 0 ? await ipServiceRepository.getBatch(id) : null;
    if (!batch || batch.campusId !== Number(actor.activeCampusId)) throw notFound("Service entry not found.", "SERVICE_ENTRY_NOT_FOUND");
    const [lines, patient] = await Promise.all([ipServiceRepository.listEntriesOfBatch(batch.id), ipServiceRepository.getPatientForSlip(batch.admissionId)]);
    const { ip } = await getRequestContext();
    await auditService.recordSafe({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_service_batches", entityId: batch.id, eventType: "IP_SERVICE_SLIP_PRINTED", summary: `Service entry ${batch.serviceNo} printed` });
    return { batch, lines, patient, totals: batchTotals(lines.filter((l) => l.status === "ACTIVE")) };
  },

  // Cancels a service line (with a reason). The order it fulfilled, if any, is waiting again so the service can be entered correctly.
  async cancelEntry(actor, entryId, input) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const entry = await ipServiceRepository.getEntryForUpdate(Number(entryId), conn);
      if (!entry || entry.campusId !== Number(actor.activeCampusId)) throw errors.validation("Service line not found.");
      return cancelIn(actor, conn, entry, data.reason);
    });
  },

  // A doctor visit: one line under its own Service #, of a visit type (a procedure of a visit category, inside its rate limits) or a direct consultation fee.
  // One visit per doctor, per type, per clinic day (the direct fees count as one type).
  async enterVisit(actor, admissionId, input) {
    await requirePermission(actor, "IP.VISIT.ADD");
    const parsed = visitSchema.safeParse(input);
    if (!parsed.success) throw errors.validation(parsed.error.issues[0].message);
    const data = parsed.data;
    if (data.discountPercent !== null) await requirePermission(actor, "IP.SERVICE.EDIT");
    const admission = await loadAdmission(actor, Number(admissionId));
    if (!(await chargeable(admission))) throw errors.validation("A visit can only be entered for an admission that stands.");
    const doctor = (await doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true })).find((d) => d.id === data.doctorId);
    if (!doctor) throw errors.validation("Choose an active doctor of this campus.");
    const time = rowTime({ performedDate: data.performedDate, performedTime: data.performedTime, admittedAt: admission.admittedAt });
    if (time.error) throw errors.validation(time.error);
    const money = rowLine({ rate: data.rate, quantity: 1, discountPercent: data.discountPercent });
    const discount = data.discountPercent === null ? null : { amount: money.discountAmount, reason: data.discountReason };

    try {
      return await withTransaction(async (conn) => {
        await ipServiceRepository.lockAdmission(admission.id, conn);
        if (data.procedureId !== null && !(await ipServiceRepository.isVisitProcedure(actor.activeCampusId, data.procedureId, conn))) throw errors.validation("This is not a visit type.");
        if (await ipServiceRepository.findSameDayVisit({ admissionId: admission.id, doctorId: data.doctorId, procedureId: data.procedureId, date: clinicDate(time.at) }, conn)) {
          const type = data.procedureId === null ? "a consultation fee" : "this visit type";
          throw new AppError(`${doctor.fullName} already has ${type} entered for that day.`, { code: "IP_VISIT_ALREADY_ENTERED", status: 409 });
        }
        const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "IP_SERVICE" });
        const batchId = await ipServiceRepository.insertBatch({ campusId: actor.activeCampusId, admissionId: admission.id, serviceNo: formatted, entryAt: toDatetime(time.at), requestId: data.requestId, createdBy: actor.id }, conn);
        const line = data.procedureId === null
          ? await directFeeIn(actor, conn, admission, data, { performedAt: time.at, batchId, discount })
          : await performIn(actor, conn, admission, { orderId: null, procedureId: data.procedureId, quantity: 1, rate: data.rate, departmentId: null, doctorId: data.doctorId }, { performedAt: time.at, batchId, discount });
        await audit(actor, conn, { eventType: "IP_VISIT_ENTERED", entityType: "ip_service_batches", entityId: batchId, summary: `Visit ${formatted} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, serviceNo: formatted, doctorId: data.doctorId, procedureId: data.procedureId, directFee: data.directFee, net: line.netAmount } });
        return { id: batchId, serviceNo: formatted, lineId: line.id, netAmount: line.netAmount };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This visit was already saved.");
      throw error;
    }
  },

  // The surgeries of one admission, one row per Service # with its four charges, and what the form needs.
  async surgeries(actor, admissionId) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const admission = await loadAdmission(actor, Number(admissionId));
    const standing = (await chargeable(admission));
    const add = standing && hasPermission(actor, "IP.SERVICE.ADD");
    const [entries, headers, masters, doctorList] = await Promise.all([
      ipServiceRepository.listEntries(admission.id),
      ipServiceRepository.listBatches(admission.id),
      add ? surgeryRepository.listSurgeries(actor.activeCampusId, { activeOnly: true }) : [],
      add ? doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }) : [],
    ]);
    const rows = headers.flatMap((header) => {
      const lines = entries.filter((e) => e.batchId === header.id && e.surgeryId);
      if (lines.length === 0) return [];
      const active = lines.filter((l) => l.status === "ACTIVE");
      const shown = active.length > 0 ? active : lines;
      const anaesthesia = (l) => l.categoryName === "Anaesthesia fee";
      return [{
        id: header.id,
        serviceNo: header.serviceNo,
        performedAt: lines[0].performedAt,
        name: lines[0].procedureName.replace(/: [^:]*$/, ""),
        surgeonName: lines.find((l) => !anaesthesia(l))?.doctorName ?? null,
        anaesthetistName: lines.find(anaesthesia)?.doctorName ?? null,
        charges: Object.fromEntries(SURGERY_CHARGES.map((c) => [c.key, shown.find((l) => l.categoryName === c.label)?.netAmount ?? null])),
        total: fromPaise(shown.reduce((t, l) => t + toPaise(l.netAmount), 0)),
        cancelled: active.length === 0,
      }];
    });
    return {
      admission: { id: admission.id, ipNo: admission.ipNo },
      surgeries: rows,
      total: fromPaise(rows.filter((r) => !r.cancelled).reduce((t, r) => t + toPaise(r.total), 0)),
      rights: { add, cancel: standing && hasPermission(actor, "IP.SERVICE.CANCEL.ADD") },
      masters,
      doctors: doctorList.map((d) => ({ id: d.id, name: d.fullName })),
      today: todayInClinic(),
    };
  },

  // A surgery done: one service line for each charge above 0, under one Service #. The amounts are the ones agreed for this patient.
  async enterSurgery(actor, admissionId, input) {
    await requirePermission(actor, "IP.SERVICE.ADD");
    const parsed = enterSurgerySchema.safeParse(input);
    if (!parsed.success) throw errors.validation(parsed.error.issues[0].message);
    const data = parsed.data;
    const admission = await loadAdmission(actor, Number(admissionId));
    if (!(await chargeable(admission))) throw errors.validation("A surgery can only be entered for an admission that stands.");
    const surgery = await surgeryRepository.getSurgery(data.surgeryId);
    if (!surgery || surgery.campusId !== Number(actor.activeCampusId) || !surgery.isActive) throw errors.validation("That surgery was not found or is no longer in use.");
    const doctorList = await doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true });
    const chosen = [data.surgeonId, data.anaesthetistId].filter((id) => id !== null);
    if (chosen.some((id) => !doctorList.some((d) => d.id === id))) throw errors.validation("Choose an active doctor of this campus.");
    const time = rowTime({ performedDate: data.performedDate, performedTime: data.performedTime, admittedAt: admission.admittedAt });
    if (time.error) throw errors.validation(time.error);

    try {
      return await withTransaction(async (conn) => {
        await ipServiceRepository.lockAdmission(admission.id, conn);
        const { formatted } = await numberingService.issue(conn, { campusId: actor.activeCampusId, documentType: "IP_SERVICE" });
        const batchId = await ipServiceRepository.insertBatch({ campusId: actor.activeCampusId, admissionId: admission.id, serviceNo: formatted, entryAt: toDatetime(time.at), requestId: data.requestId, createdBy: actor.id }, conn);
        const charged = SURGERY_CHARGES.filter((c) => toPaise(data[c.key]) > 0);
        for (const c of charged) {
          const amount = fromPaise(toPaise(data[c.key]));
          const doctorId = c.key === "anaesthesiaFee" ? data.anaesthetistId : data.surgeonId;
          await ipServiceRepository.insertEntry(
            { campusId: actor.activeCampusId, admissionId: admission.id, orderId: null, batchId, performedAt: toDatetime(time.at), procedureId: null, surgeryId: surgery.id, procedureCode: surgery.code, procedureName: `${surgery.name}: ${c.label}`.slice(0, 150), groupName: SURGERY_GROUP, categoryName: c.label, departmentId: null, doctorId, quantity: 1, rate: amount, amount, discountAmount: "0.00", discountReason: null, netAmount: amount, performedBy: null, remarks: null, createdBy: actor.id },
            conn,
          );
        }
        const total = fromPaise(charged.reduce((t, c) => t + toPaise(data[c.key]), 0));
        await audit(actor, conn, { eventType: "IP_SURGERY_ENTERED", entityType: "ip_service_batches", entityId: batchId, summary: `Surgery ${surgery.code} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, serviceNo: formatted, surgeryId: surgery.id, surgeonId: data.surgeonId, anaesthetistId: data.anaesthetistId, total } });
        return { id: batchId, serviceNo: formatted, total };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("This surgery was already saved.");
      throw error;
    }
  },

  // Cancels every standing charge of a surgery with one reason.
  async cancelSurgery(actor, batchId, input) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    const header = await ipServiceRepository.getBatch(Number(batchId));
    if (!header || header.campusId !== Number(actor.activeCampusId)) throw errors.validation("Surgery not found.");
    const admission = await loadAdmission(actor, header.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("The patient is no longer admitted: this surgery cannot be cancelled here.");
    return withTransaction(async (conn) => {
      const lines = (await ipServiceRepository.listEntriesOfBatch(header.id, conn)).filter((l) => l.status === "ACTIVE");
      if (lines.length === 0 || lines.some((l) => !l.surgeryId)) throw errors.validation("This surgery is already cancelled.");
      for (const line of lines) await cancelIn(actor, conn, await ipServiceRepository.getEntryForUpdate(line.id, conn), data.reason);
      await audit(actor, conn, { eventType: "IP_SURGERY_CANCELLED", entityType: "ip_service_batches", entityId: header.id, summary: `Surgery ${header.serviceNo} cancelled for ${admission.ipNo}`, newValues: { admissionId: admission.id, serviceNo: header.serviceNo, lines: lines.length, reason: data.reason } });
      return { admissionId: admission.id };
    });
  },

  // Cancels a doctor visit (with a reason). Only a visit line: any other service is cancelled with the service right.
  async cancelVisit(actor, entryId, input) {
    await requirePermission(actor, "IP.VISIT.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const entry = await ipServiceRepository.getEntryForUpdate(Number(entryId), conn);
      if (!entry || entry.campusId !== Number(actor.activeCampusId)) throw errors.validation("Visit not found.");
      if (entry.surgeryId) throw errors.validation("This line is not a doctor visit.");
      if (entry.procedureId !== null && !(await ipServiceRepository.isVisitProcedure(actor.activeCampusId, entry.procedureId, conn))) throw errors.validation("This line is not a doctor visit.");
      return cancelIn(actor, conn, entry, data.reason);
    });
  },

  async discount(actor, entryId, input) {
    await requirePermission(actor, "IP.SERVICE.EDIT");
    const data = discountSchema.parse(input);
    return withTransaction(async (conn) => {
      const entry = await ipServiceRepository.getEntryForUpdate(Number(entryId), conn);
      if (!entry || entry.campusId !== Number(actor.activeCampusId)) throw errors.validation("Service line not found.");
      if (entry.status !== "ACTIVE") throw errors.validation("A cancelled line cannot be discounted.");
      const discount = discountOf(entry.amount, data);
      if (discount === null) throw errors.validation("The discount is more than the amount.");
      const net = fromPaise(toPaise(entry.amount) - toPaise(discount));
      if (!(await ipServiceRepository.setDiscount(entry.id, { discountAmount: discount, reason: data.reason, netAmount: net }, conn))) throw errors.validation("This line is not open any more.");
      await audit(actor, conn, { eventType: "IP_SERVICE_DISCOUNTED", entityId: entry.id, summary: `Discount on service line ${entry.procedureCode}`, oldValues: { discountAmount: entry.discountAmount }, newValues: { admissionId: entry.admissionId, discountAmount: discount, reason: data.reason } });
      return { admissionId: entry.admissionId };
    });
  },
};
