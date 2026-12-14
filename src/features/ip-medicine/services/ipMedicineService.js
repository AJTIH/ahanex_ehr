import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, asStockBusy, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { fromPaise, toPaise } from "@/features/billing/rules/bill-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as masterRepository from "@/features/inventory/repositories/masterRepository";
import * as stockRepository from "@/features/inventory/repositories/stockRepository";
import { expiryState } from "@/features/inventory/rules/stock-rules";
import { stockService } from "@/features/inventory/services/stockService";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import * as ipMedicineRepository from "@/features/ip-medicine/repositories/ipMedicineRepository";
import { allocateFefo, endDateOf, estimateQuantity, issueCharge, scheduleDoses } from "@/features/ip-medicine/rules/medicine-rules";
import { administerSchema, asNeededSchema, issueSchema, orderSchema, returnSchema, stopSchema } from "@/features/ip-medicine/validations/medicine-validation";
import { chargeable } from "@/features/ip-discharge-entry/services/chargeable";

// The one owner of IP medicine orders, the medication chart (doses), the medicines issued to the patient and what is returned. Ordering, issuing and giving are
// three separate transactions with three separate rights. Stock moves only through stockService, with a ledger row, in the issue's own transaction. Nothing is
// deleted: a dose is recorded once, an order is stopped (its unfinished doses are cancelled), a return is a new row.

const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_medicine_orders", ...entry }, conn);
}

async function loadAdmission(actor, id) {
  const admission = await ipMedicineRepository.getAdmissionForMedicine(id);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

const clinicInstant = (date, time) => new Date(`${date}T${time}:00+05:30`);

export const ipMedicineService = {
  // The medicine desk: doses due now (and overdue), orders that still need medicine from the pharmacy, and the admissions with what is charged so far.
  async overview(actor) {
    await requirePermission(actor, "IP.MEDICINE.VIEW");
    const [due, toIssue, admissions] = await Promise.all([
      ipMedicineRepository.listDueDoses(actor.activeCampusId, new Date(Date.now() + 60 * 60 * 1000)),
      ipMedicineRepository.listOrdersToIssue(actor.activeCampusId),
      ipMedicineRepository.listStandingWithMedicine(actor.activeCampusId),
    ]);
    const overdueBefore = Date.now() - 30 * 60 * 1000;
    return { due: due.map((d) => ({ ...d, overdue: new Date(d.scheduledAt).getTime() < overdueBefore })), toIssue, admissions, canGive: hasPermission(actor, "IP.MAR.ADD"), canIssue: hasPermission(actor, "IP.MEDISSUE.ADD") };
  },

  // One admission: orders (with what is issued), the medication chart, the issues, the charge, what the user may do, and the pickers of the forms.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.MEDICINE.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [orders, doses, issues] = await Promise.all([ipMedicineRepository.listOrders(admission.id), ipMedicineRepository.listDoses(admission.id), ipMedicineRepository.listIssues(admission.id)]);
    const standing = await chargeable(admission);
    const rights = {
      order: standing && hasPermission(actor, "IP.MEDORDER.ADD"),
      give: admission.status === "ADMITTED" && hasPermission(actor, "IP.MAR.ADD"),
      issue: standing && hasPermission(actor, "IP.MEDISSUE.ADD"),
      returnIssue: hasPermission(actor, "IP.MEDISSUE.ADD"),
    };
    const chargePaise = issues.reduce((t, i) => t + issueCharge(i), 0);
    const pickers = rights.order || rights.issue ? await this.pickers(actor) : null;
    return { admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status }, orders, doses, issues, charge: fromPaise(chargePaise), rights, pickers, today: todayInClinic() };
  },

  // The pharmacy bill of one admission: what was issued, what came back, and the difference that is charged.
  async pharmacyBill(actor, admissionId) {
    await requirePermission(actor, "IP.MEDICINE.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [issues, returns] = await Promise.all([ipMedicineRepository.listIssues(admission.id), ipMedicineRepository.listReturns(admission.id)]);
    const may = hasPermission(actor, "IP.MEDISSUE.ADD");
    const rights = { add: may && (await chargeable(admission)), returnIssue: may };
    const items = rights.add ? (await this.pickers(actor)).items : [];
    const sum = (rows) => rows.reduce((t, r) => t + toPaise(r.rate) * r.quantity, 0);
    const billed = sum(issues);
    const returned = sum(returns);
    return { admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status }, rights, items, issues, returns, totals: { billed: fromPaise(billed), returned: fromPaise(returned), net: fromPaise(billed - returned) } };
  },

  // The pharmacy bill opened by the patient number (IP no or UHID).
  async pharmacyBillByNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.MEDICINE.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase().slice(0, 30);
    const match = number ? await ipServiceRepository.findStandingByNumber(actor.activeCampusId, number) : null;
    if (!match) return { found: false };
    const [data, card] = await Promise.all([ipMedicineService.pharmacyBill(actor, match.id), ipServiceRepository.getAdmissionCard(match.id)]);
    return { found: true, data, card };
  },

  // The medicines (active items) and the frequencies of the Frequencies master with their units a day, for the forms.
  async pickers(actor) {
    const [items, frequencies] = await Promise.all([masterRepository.listItems(actor.activeCampusId, { activeOnly: true }), clinicMasterRepository.listRows(CLINIC_MASTERS.frequencies, actor.activeCampusId)]);
    return {
      items: items.map((i) => ({ id: i.id, code: i.code, name: i.name, unit: i.unit })),
      frequencies: frequencies.filter((f) => Number(f.is_active) === 1).map((f) => ({ id: Number(f.id), name: f.name, perDay: f.amount == null ? null : Number(f.amount) })),
    };
  },

  // The doctor's medication order. The doses are scheduled from now on (as-needed orders have none until a dose is given).
  async order(actor, input) {
    await requirePermission(actor, "IP.MEDORDER.ADD");
    const data = orderSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("A medicine can only be ordered for an admission that stands.");
    if (data.startDate < todayInClinic()) throw errors.validation("The start date cannot be in the past.");
    const item = await masterRepository.getItem(data.itemId);
    if (!item || item.campusId !== Number(actor.activeCampusId)) throw errors.validation("That medicine was not found.");
    if (!item.isActive) throw errors.validation(`${item.name} is no longer in use.`);
    const doctorId = await doctorRepository.findByUserId(actor.id);
    const endDate = endDateOf(data.startDate, data.durationDays);
    const estimatedQty = estimateQuantity(data);
    const doses = scheduleDoses(data);

    return withTransaction(async (conn) => {
      const id = await ipMedicineRepository.insertOrder({ ...data, campusId: actor.activeCampusId, endDate, estimatedQty, doctorId: doctorId ?? null, orderedBy: actor.id }, conn);
      for (const d of doses) await ipMedicineRepository.insertDose({ campusId: actor.activeCampusId, admissionId: admission.id, orderId: id, scheduledAt: d.scheduledAt }, conn);
      await audit(actor, conn, { eventType: "IP_MEDICINE_ORDERED", entityId: id, summary: `${item.code} ordered for ${admission.ipNo}`, newValues: { admissionId: admission.id, itemId: item.id, route: data.route, timesPerDay: data.timesPerDay, durationDays: data.durationDays, doses: doses.length } });
      return { id, doses: doses.length };
    });
  },

  // Stops an order: the doses that were not given are cancelled.
  async stop(actor, orderId, input) {
    await requirePermission(actor, "IP.MEDORDER.ADD");
    const data = stopSchema.parse(input);
    return withTransaction(async (conn) => {
      const order = await ipMedicineRepository.getOrderForUpdate(Number(orderId), conn);
      if (!order || order.campusId !== Number(actor.activeCampusId)) throw errors.validation("Order not found.");
      if (!(await ipMedicineRepository.stopOrder(order.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.validation("This order is already stopped.");
      const cancelled = await ipMedicineRepository.cancelPendingDoses(order.id, conn);
      await audit(actor, conn, { eventType: "IP_MEDICINE_STOPPED", entityId: order.id, summary: "Medicine order stopped", newValues: { admissionId: order.admissionId, reason: data.reason, dosesCancelled: cancelled } });
      return { admissionId: order.admissionId };
    });
  },

  // Records what happened to a scheduled dose (given, not given, held, refused). A dose is recorded once.
  async administer(actor, doseId, input) {
    await requirePermission(actor, "IP.MAR.ADD");
    const data = administerSchema.parse(input);
    let actualAt = new Date();
    if (data.actualDate) {
      actualAt = clinicInstant(data.actualDate, data.actualTime);
      if (Number.isNaN(actualAt.getTime())) throw errors.validation("Enter a valid date and time.");
      if (actualAt.getTime() > Date.now() + 5 * 60 * 1000) throw errors.validation("The time cannot be in the future.");
    }
    return withTransaction(async (conn) => {
      const dose = await ipMedicineRepository.getDoseForUpdate(Number(doseId), conn);
      if (!dose || dose.campusId !== Number(actor.activeCampusId)) throw errors.validation("Dose not found.");
      const admission = await loadAdmission(actor, dose.admissionId);
      if (admission.status !== "ADMITTED") throw errors.validation("The chart of an admission that does not stand cannot be changed.");
      const order = await ipMedicineRepository.getOrderForUpdate(dose.orderId, conn);
      if (!(await ipMedicineRepository.recordDose(dose.id, { status: data.status, actualAt, givenDose: data.status === "GIVEN" ? data.givenDose : null, route: null, userId: actor.id, remarks: data.remarks }, conn))) throw errors.conflict("This dose was already recorded.");
      await audit(actor, conn, { eventType: "IP_DOSE_RECORDED", entityType: "ip_medicine_doses", entityId: dose.id, summary: `Dose ${data.status.toLowerCase().replace("_", " ")} on ${admission.ipNo}`, newValues: { admissionId: admission.id, orderId: order?.id ?? null, status: data.status } });
      return { admissionId: admission.id };
    });
  },

  // An as-needed (SOS) dose that was given now.
  async giveAsNeeded(actor, orderId, input) {
    await requirePermission(actor, "IP.MAR.ADD");
    const data = asNeededSchema.parse(input);
    return withTransaction(async (conn) => {
      const order = await ipMedicineRepository.getOrderForUpdate(Number(orderId), conn);
      if (!order || order.campusId !== Number(actor.activeCampusId)) throw errors.validation("Order not found.");
      if (order.timesPerDay !== null) throw errors.validation("Only an as-needed order takes a dose like this; record the scheduled doses on the chart.");
      if (order.status !== "ACTIVE") throw errors.validation("This order is stopped.");
      const admission = await loadAdmission(actor, order.admissionId);
      if (admission.status !== "ADMITTED") throw errors.validation("The chart of an admission that does not stand cannot be changed.");
      const now = new Date();
      const ok = await ipMedicineRepository.insertDose({ campusId: actor.activeCampusId, admissionId: admission.id, orderId: order.id, scheduledAt: now, status: "GIVEN", actualAt: now, givenDose: data.givenDose, administeredBy: actor.id, remarks: data.remarks, asNeeded: true }, conn);
      if (!ok) throw errors.conflict("A dose was just recorded at the same moment. Try again.");
      await audit(actor, conn, { eventType: "IP_DOSE_RECORDED", entityType: "ip_medicine_doses", entityId: order.id, summary: `As-needed dose given on ${admission.ipNo}`, newValues: { admissionId: admission.id, orderId: order.id, status: "GIVEN", asNeeded: true } });
      return { admissionId: admission.id };
    });
  },

  // The pharmacy issues medicine to the patient, first-expiry-first from the batches, for an order or as an emergency issue (no order, with the reason).
  // The stock goes down in this transaction, with a ledger row for each batch.
  async issue(actor, input) {
    await requirePermission(actor, "IP.MEDISSUE.ADD");
    const data = issueSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("Medicine can only be issued to an admission that stands.");

    return withTransaction(async (conn) => {
      // The store the medicine is issued from (the requested one when it is mapped to IP medicines, else the default); none mapped = 409, nothing written.
      const departmentId = await storeMapService.resolveDepartment(conn, actor, "IP_MEDICINES", data.departmentId);
      let itemId = data.itemId;
      let order = null;
      if (data.orderId !== null) {
        order = await ipMedicineRepository.getOrderForUpdate(data.orderId, conn);
        if (!order || order.campusId !== Number(actor.activeCampusId) || order.admissionId !== admission.id) throw errors.validation("That order is not this admission's.");
        if (order.status !== "ACTIVE") throw errors.validation("That order is stopped.");
        itemId = order.itemId;
        if (order.estimatedQty !== null) {
          const issued = await ipMedicineRepository.issuedNet(order.id, conn);
          if (issued + data.quantity > order.estimatedQty) throw errors.validation(`This order needs ${order.estimatedQty} in all and ${issued} is already issued: ${Math.max(order.estimatedQty - issued, 0)} more at most.`);
        }
      }
      const item = await masterRepository.getItem(itemId, conn);
      if (!item || item.campusId !== Number(actor.activeCampusId) || !item.isActive) throw errors.validation("That medicine was not found or is no longer in use.");

      const today = todayInClinic();
      const stocked = (await stockRepository.listStockedBatches(actor.activeCampusId, { departmentId }, conn)).filter((b) => b.itemId === item.id && expiryState(b.expiryDate, today) !== "EXPIRED");
      const { allocations, shortage } = allocateFefo(stocked, data.quantity);
      if (shortage > 0) throw errors.validation(`${item.name}: only ${data.quantity - shortage} ${item.unit} is in stock.`);
      const locked = await stockService.lockBatches(conn, actor, allocations.map((a) => a.batchId), departmentId);

      const issueIds = [];
      for (const a of allocations) {
        const batch = locked.get(a.batchId);
        const id = await ipMedicineRepository.insertIssue({ campusId: actor.activeCampusId, departmentId, admissionId: admission.id, orderId: order?.id ?? null, kind: order ? "ORDER" : "EMERGENCY", itemId: item.id, batchId: batch.id, itemCode: item.code, itemName: item.name, batchNo: batch.batchNo, expiryDate: batch.expiryDate, quantity: a.quantity, rate: batch.mrp, remarks: data.remarks, issuedBy: actor.id }, conn);
        await stockService.issueToAdmission(conn, actor, { batch, quantity: a.quantity, issueId: id, ipNo: admission.ipNo });
        issueIds.push(id);
      }
      await audit(actor, conn, { eventType: "IP_MEDICINE_ISSUED", entityType: "ip_medicine_issues", entityId: issueIds[0], summary: `${item.code} × ${data.quantity} issued to ${admission.ipNo}`, newValues: { admissionId: admission.id, orderId: order?.id ?? null, itemId: item.id, quantity: data.quantity, batches: allocations.length } });
      return { issueIds, quantity: data.quantity };
    }).catch((error) => {
      throw asStockBusy(error);
    });
  },

  // Unused medicine comes back to the pharmacy: it goes into the same batch, and the patient is charged for what was kept.
  async returnIssue(actor, issueId, input) {
    await requirePermission(actor, "IP.MEDISSUE.ADD");
    const data = returnSchema.parse(input);
    return withTransaction(async (conn) => {
      const issue = await ipMedicineRepository.getIssueForUpdate(Number(issueId), conn);
      if (!issue || issue.campusId !== Number(actor.activeCampusId)) throw errors.validation("Issue not found.");
      const left = issue.quantity - issue.returnedQty;
      if (data.quantity > left) throw errors.validation(`Only ${left} of this issue can be returned.`);
      const admission = await loadAdmission(actor, issue.admissionId);
      await ipMedicineRepository.insertReturn({ campusId: actor.activeCampusId, issueId: issue.id, quantity: data.quantity, reason: data.reason, returnedBy: actor.id }, conn);
      await stockService.returnFromAdmission(conn, actor, { batchId: issue.batchId, departmentId: issue.departmentId, quantity: data.quantity, issueId: issue.id, ipNo: admission.ipNo });
      await audit(actor, conn, { eventType: "IP_MEDICINE_RETURNED", entityType: "ip_medicine_issues", entityId: issue.id, summary: `${issue.itemCode} × ${data.quantity} returned from ${admission.ipNo}`, newValues: { admissionId: admission.id, quantity: data.quantity, reason: data.reason } });
      return { admissionId: admission.id };
    });
  },
};
