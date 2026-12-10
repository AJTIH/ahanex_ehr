import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { fromPaise, rateInRange, toPaise } from "@/features/billing/rules/bill-rules";
import { discountOf } from "@/features/ip-room-rent/rules/rent-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import { batchTotals, rowLine, rowTime } from "@/features/ip-service/rules/service-batch-rules";
import { feeService } from "@/features/consultation-fee/services/feeService";
import { DIRECT_FEES, DIRECT_LINE } from "@/features/ip-visit/constants/visit-constants";
import { clinicDate } from "@/features/ip-visit/rules/visit-rules";
import { visitSchema } from "@/features/ip-visit/validations/visit-validation";
import { batchSchema, cancelSchema, discountSchema, entrySchema, orderSchema, settingsSchema } from "@/features/ip-service/validations/service-validation";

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

const allowDirectOf = async (campusId) => (await ipServiceRepository.getSettings(campusId))?.allowDirect ?? true;

// What the Consultation fee master says a direct fee is for this doctor and patient today; null when no fee is set (the desk types the amount).
async function masterFee(actor, conn, admission, feeType, doctorId) {
  const categoryId = await ipServiceRepository.getPatientCategory(admission.id, conn);
  try {
    return (await feeService.quote(conn, { campusId: actor.activeCampusId, feeType, doctorId, categoryId, onDate: todayInClinic() })).amount;
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

// The line of a direct consultation fee: no procedure, no rate limits. The audit keeps the master's amount beside the amount charged.
async function directFeeIn(actor, conn, admission, data, { performedAt, batchId, discount }) {
  const fee = DIRECT_FEES[data.directFee];
  const amount = data.rate;
  const discountAmount = discount?.amount ?? "0.00";
  const netAmount = fromPaise(toPaise(amount) - toPaise(discountAmount));
  const masterAmount = await masterFee(actor, conn, admission, fee.feeType, data.doctorId);
  const id = await ipServiceRepository.insertEntry(
    { campusId: actor.activeCampusId, admissionId: admission.id, orderId: null, batchId, performedAt: toDatetime(performedAt), procedureId: null, procedureCode: DIRECT_LINE.code, procedureName: fee.name, groupName: DIRECT_LINE.group, categoryName: DIRECT_LINE.category, departmentId: null, doctorId: data.doctorId, quantity: 1, rate: data.rate, amount, discountAmount, discountReason: discount?.reason ?? null, netAmount, performedBy: null, remarks: null, createdBy: actor.id },
    conn,
  );
  await audit(actor, conn, { eventType: "IP_SERVICE_ENTERED", entityId: id, summary: `Service ${DIRECT_LINE.code} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, batchId, procedureId: null, quantity: 1, amount, discountAmount, masterAmount } });
  return { id, amount, discountAmount, netAmount };
}

// Cancels a locked line (with its reason) and sets the order it fulfilled, if any, waiting again.
async function cancelIn(actor, conn, entry, reason) {
  if (!(await ipServiceRepository.cancelEntry(entry.id, { userId: actor.id, reason }, conn))) throw errors.validation("This line is already cancelled.");
  if (entry.orderId !== null) await ipServiceRepository.moveOrder(entry.orderId, "PERFORMED", "ORDERED", {}, conn);
  await audit(actor, conn, { eventType: "IP_SERVICE_CANCELLED", entityId: entry.id, summary: `Service line ${entry.procedureCode} cancelled`, newValues: { admissionId: entry.admissionId, amount: entry.netAmount, reason, orderReopened: entry.orderId !== null } });
  return { admissionId: entry.admissionId };
}

export const ipServiceService = {
  // The IP service desk: what is ordered and waiting, and the admissions that stand with the services charged so far.
  async overview(actor) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const [pending, admissions, allowDirect] = await Promise.all([ipServiceRepository.listPendingOrders(actor.activeCampusId), ipServiceRepository.listStandingWithServices(actor.activeCampusId), allowDirectOf(actor.activeCampusId)]);
    return { pending, admissions, allowDirect, canSetPolicy: hasPermission(actor, "IP.SERVICE.POLICY.EDIT"), canPerform: hasPermission(actor, "IP.SERVICE.ADD") };
  },

  async updateSettings(actor, input) {
    await requirePermission(actor, "IP.SERVICE.POLICY.EDIT");
    const data = settingsSchema.parse(input);
    return withTransaction(async (conn) => {
      const before = (await ipServiceRepository.getSettings(actor.activeCampusId, conn))?.allowDirect ?? true;
      await ipServiceRepository.upsertSettings(actor.activeCampusId, { allowDirect: data.allowDirect, userId: actor.id }, conn);
      await audit(actor, conn, { eventType: "IP_SERVICE_POLICY_CHANGED", entityType: "ip_service_settings", entityId: actor.activeCampusId, summary: `Direct service entry ${data.allowDirect ? "allowed" : "stopped"}`, oldValues: { allowDirect: before }, newValues: data });
      return { ok: true };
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
    return { found: true, patient: { name: match.patientName, uhid: match.uhid, ipNo: match.ipNo }, data: await ipServiceService.forAdmission(actor, match.id) };
  },

  // One admission: its orders, its services with the totals, what the user may do, and the pickers of the forms.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [orders, entries, allowDirect, headers] = await Promise.all([ipServiceRepository.listOrders(admission.id), ipServiceRepository.listEntries(admission.id), allowDirectOf(actor.activeCampusId), ipServiceRepository.listBatches(admission.id)]);
    const standing = admission.status === "ADMITTED";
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
      allowDirect,
      rights: { order: canOrder, perform: canPerform, direct: canPerform && allowDirect, discount: hasPermission(actor, "IP.SERVICE.EDIT"), cancel: hasPermission(actor, "IP.SERVICE.CANCEL.ADD"), print: hasPermission(actor, "IP.SERVICE.PRINT") },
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
    if (admission.status !== "ADMITTED") throw errors.validation("A service can only be ordered for an admission that stands.");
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

  // A service performed: from a doctor's order, or directly (when the hospital allows that). The rate must stay between the service's lowest and highest.
  async perform(actor, input) {
    await requirePermission(actor, "IP.SERVICE.ADD");
    const data = entrySchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (admission.status !== "ADMITTED") throw errors.validation("A service can only be entered for an admission that stands.");
    if (data.orderId === null && !(await allowDirectOf(actor.activeCampusId))) throw errors.validation("Services can only be entered from a doctor's order. Pick the order, or ask for direct entry to be allowed.");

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
    const admission = await loadAdmission(actor, Number(admissionId));
    if (admission.status !== "ADMITTED") throw errors.validation("A service can only be entered for an admission that stands.");
    const allowDirect = await allowDirectOf(actor.activeCampusId);
    const [departments, doctorList] = await Promise.all([ipServiceRepository.listDepartments(actor.activeCampusId), doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true })]);
    const now = new Date();
    const entry = rowTime({ entryDate: data.entryDate, entryTime: data.entryTime, now, admittedAt: admission.admittedAt });
    if (entry.error) throw errors.validation(`Entry date: ${entry.error}`);
    const lines = data.rows.map((row, i) => {
      const fail = (message) => errors.validation(`Row ${i + 1}: ${message}`);
      if (row.orderId === null && !allowDirect) throw fail("Services can only be entered from a doctor's order. Pick the order, or ask for direct entry to be allowed.");
      if (row.departmentId !== null && !departments.some((d) => d.id === row.departmentId)) throw fail("Choose an active department of this campus.");
      if (row.doctorId !== null && !doctorList.some((d) => d.id === row.doctorId)) throw fail("Choose an active doctor of this campus.");
      const time = rowTime({ entryDate: data.entryDate, entryTime: data.entryTime, performedDate: row.performedDate, performedTime: row.performedTime, now, admittedAt: admission.admittedAt });
      if (time.error) throw fail(time.error);
      const money = rowLine({ rate: row.rate, quantity: row.quantity, discountPercent: row.discountPercent });
      return { row, performedAt: time.at, discount: row.discountPercent === null ? null : { amount: money.discountAmount, reason: row.discountReason } };
    });

    try {
      return await withTransaction(async (conn) => {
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
        await audit(actor, conn, { eventType: "IP_SERVICE_BATCH_ENTERED", entityType: "ip_service_batches", entityId: batchId, summary: `Service entry ${formatted} saved for ${admission.ipNo} (${done.length} line${done.length === 1 ? "" : "s"})`, newValues: { admissionId: admission.id, serviceNo: formatted, lines: done.length, net: totals.net } });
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
  // A visit follows no order, so the direct-entry policy does not apply. One visit per doctor, per type, per clinic day (the direct fees count as one type).
  async enterVisit(actor, admissionId, input) {
    await requirePermission(actor, "IP.VISIT.ADD");
    const parsed = visitSchema.safeParse(input);
    if (!parsed.success) throw errors.validation(parsed.error.issues[0].message);
    const data = parsed.data;
    if (data.discountPercent !== null) await requirePermission(actor, "IP.SERVICE.EDIT");
    const admission = await loadAdmission(actor, Number(admissionId));
    if (admission.status !== "ADMITTED") throw errors.validation("A visit can only be entered for an admission that stands.");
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

  // Cancels a doctor visit (with a reason). Only a visit line: any other service is cancelled with the service right.
  async cancelVisit(actor, entryId, input) {
    await requirePermission(actor, "IP.VISIT.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const entry = await ipServiceRepository.getEntryForUpdate(Number(entryId), conn);
      if (!entry || entry.campusId !== Number(actor.activeCampusId)) throw errors.validation("Visit not found.");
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
