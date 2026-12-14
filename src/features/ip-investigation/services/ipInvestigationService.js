import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import * as ipInvestigationRepository from "@/features/ip-investigation/repositories/ipInvestigationRepository";
import { CHARGED_STATUSES } from "@/features/ip-investigation/constants/investigation-constants";
import { billSchema, cancelSchema, collectSchema, orderSchema, resultSchema, reviewSchema } from "@/features/ip-investigation/validations/investigation-validation";
import { chargeable } from "@/features/ip-discharge-entry/services/chargeable";

// The one owner of IP investigation orders: ordered by a doctor, the sample taken or the test done (the moment it is charged, at the Procedure master's rate of
// that day), the result entered, the report approved, and the approved report reviewed by the doctor. Each step has its own right and moves the order one
// status forward; nothing is deleted (a cancellation carries its reason and is only possible before the result).

const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "ip_investigation_orders", ...entry }, conn);
}

async function loadAdmission(actor, id) {
  const admission = await ipInvestigationRepository.getAdmissionForInvestigation(id);
  if (!admission || admission.campusId !== Number(actor.activeCampusId)) throw notFound();
  return admission;
}

// The order, locked, of this campus.
async function loadOrder(actor, id, conn) {
  const order = await ipInvestigationRepository.getForUpdate(Number(id), conn);
  if (!order || order.campusId !== Number(actor.activeCampusId)) throw new AppError("Investigation not found.", { code: "IP_INVESTIGATION_NOT_FOUND", status: 404 });
  return order;
}

const conflict = () => errors.conflict("That investigation was just handled by someone else. Refresh and check.");

export const ipInvestigationService = {
  // The investigation desk: the work still open, by stage, and the admissions that stand.
  async overview(actor) {
    await requirePermission(actor, "IP.INVEST.VIEW");
    const [open, admissions] = await Promise.all([ipInvestigationRepository.listOpen(actor.activeCampusId), ipInvestigationRepository.listStandingWithCounts(actor.activeCampusId)]);
    return {
      toCollect: open.filter((o) => o.status === "ORDERED"),
      toResult: open.filter((o) => o.status === "COLLECTED"),
      toApprove: open.filter((o) => o.status === "RESULTED"),
      toReview: open.filter((o) => o.status === "APPROVED"),
      admissions,
      rights: { collect: hasPermission(actor, "IP.INVEST.COLLECT.ADD"), result: hasPermission(actor, "IP.INVEST.RESULT.ADD"), approve: hasPermission(actor, "IP.INVEST.APPROVE.ADD"), review: hasPermission(actor, "IP.INVEST.REVIEW.ADD") },
    };
  },

  // One admission: its tests with their results, what the user may do, and the test picker.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.INVEST.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const orders = await ipInvestigationRepository.listForAdmission(admission.id);
    const standing = (await chargeable(admission));
    const rights = {
      order: standing && hasPermission(actor, "IP.INVEST.ORDER.ADD"),
      collect: hasPermission(actor, "IP.INVEST.COLLECT.ADD"),
      result: hasPermission(actor, "IP.INVEST.RESULT.ADD"),
      approve: hasPermission(actor, "IP.INVEST.APPROVE.ADD"),
      review: hasPermission(actor, "IP.INVEST.REVIEW.ADD"),
      cancel: hasPermission(actor, "IP.INVEST.CANCEL.ADD"),
    };
    const tests = rights.order ? await this.tests(actor) : null;
    return { admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status }, orders, rights, tests };
  },

  // The investigation billing screen of one admission: the tests billed (and any still waiting to be billed), the total, and the test picker.
  async billing(actor, admissionId) {
    await requirePermission(actor, "IP.INVEST.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const orders = await ipInvestigationRepository.listForAdmission(admission.id);
    const standing = (await chargeable(admission));
    const rights = {
      add: standing && hasPermission(actor, "IP.INVEST.ORDER.ADD") && hasPermission(actor, "IP.INVEST.COLLECT.ADD"),
      collect: standing && hasPermission(actor, "IP.INVEST.COLLECT.ADD"),
      cancel: hasPermission(actor, "IP.INVEST.CANCEL.ADD"),
    };
    const total = orders.filter((o) => CHARGED_STATUSES.includes(o.status)).reduce((t, o) => t + Math.round(Number(o.rate) * 100), 0);
    return { admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status }, orders, total: (total / 100).toFixed(2), rights, tests: rights.add ? await this.tests(actor) : null };
  },

  // The same screen opened by the patient number (IP no or UHID).
  async billingByNumber(actor, rawNumber) {
    await requirePermission(actor, "IP.INVEST.VIEW");
    const number = String(rawNumber ?? "").trim().toUpperCase().slice(0, 30);
    const match = number ? await ipServiceRepository.findStandingByNumber(actor.activeCampusId, number) : null;
    if (!match) return { found: false };
    const [data, card] = await Promise.all([ipInvestigationService.billing(actor, match.id), ipServiceRepository.getAdmissionCard(match.id)]);
    return { found: true, data, card };
  },

  // Direct billing: each test chosen is saved and charged at once, at the Procedure master's rate of today.
  async bill(actor, input) {
    await requirePermission(actor, "IP.INVEST.ORDER.ADD");
    await requirePermission(actor, "IP.INVEST.COLLECT.ADD");
    const data = billSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("A test can only be billed to an admission that stands.");
    const ids = [...new Set(data.procedureIds)];
    const doctorId = await doctorRepository.findByUserId(actor.id);
    return withTransaction(async (conn) => {
      const procedures = await procedureRepository.getProceduresForBill(actor.activeCampusId, ids, conn);
      if (procedures.length !== ids.length) throw errors.validation("One of the tests was not found.");
      const bad = procedures.find((p) => !p.isActive || !p.groupIsInvestigation);
      if (bad) throw errors.validation(`${bad.name} is not an investigation in use.`);
      const created = [];
      for (const p of procedures) {
        const id = await ipInvestigationRepository.insertOrder({ campusId: actor.activeCampusId, admissionId: admission.id, procedureId: p.id, procedureCode: p.code, procedureName: p.name, groupName: p.groupName, priority: "ROUTINE", clinicalNotes: null, doctorId: doctorId ?? null, orderedBy: actor.id }, conn);
        if (!(await ipInvestigationRepository.markCollected(id, { userId: actor.id, sampleNote: null, rate: p.rate }, conn))) throw conflict();
        created.push(id);
        await audit(actor, conn, { eventType: "IP_INVESTIGATION_BILLED", entityId: id, summary: `${p.code} billed to ${admission.ipNo}`, newValues: { admissionId: admission.id, procedureId: p.id, rate: p.rate } });
      }
      return { ids: created };
    });
  },

  // The tests: active procedures of the groups ticked "Investigation group".
  async tests(actor) {
    const list = await procedureRepository.listProcedures(actor.activeCampusId, { activeOnly: true });
    return list.filter((p) => p.groupIsInvestigation).map((p) => ({ id: p.id, code: p.code, name: p.name, groupName: p.groupName, rate: p.rate }));
  },

  // The tests ordered for a standing admission, one order each. The doctor the login is linked to, when there is one, is recorded.
  async order(actor, input) {
    await requirePermission(actor, "IP.INVEST.ORDER.ADD");
    const data = orderSchema.parse(input);
    const admission = await loadAdmission(actor, data.admissionId);
    if (!(await chargeable(admission))) throw errors.validation("A test can only be ordered for an admission that stands.");
    const ids = [...new Set(data.procedureIds)];
    const doctorId = await doctorRepository.findByUserId(actor.id);
    return withTransaction(async (conn) => {
      const procedures = await procedureRepository.getProceduresForBill(actor.activeCampusId, ids, conn);
      if (procedures.length !== ids.length) throw errors.validation("One of the tests was not found.");
      const bad = procedures.find((p) => !p.isActive || !p.groupIsInvestigation);
      if (bad) throw errors.validation(`${bad.name} is not an investigation in use.`);
      const created = [];
      for (const p of procedures) {
        const id = await ipInvestigationRepository.insertOrder({ campusId: actor.activeCampusId, admissionId: admission.id, procedureId: p.id, procedureCode: p.code, procedureName: p.name, groupName: p.groupName, priority: data.priority, clinicalNotes: data.clinicalNotes, doctorId: doctorId ?? null, orderedBy: actor.id }, conn);
        created.push(id);
        await audit(actor, conn, { eventType: "IP_INVESTIGATION_ORDERED", entityId: id, summary: `${p.code} ordered for ${admission.ipNo}`, newValues: { admissionId: admission.id, procedureId: p.id, priority: data.priority } });
      }
      return { ids: created };
    });
  },

  // The sample is taken or the test is done: from now the test is charged (the master's rate of today).
  async collect(actor, orderId, input) {
    await requirePermission(actor, "IP.INVEST.COLLECT.ADD");
    const data = collectSchema.parse(input ?? {});
    return withTransaction(async (conn) => {
      const order = await loadOrder(actor, orderId, conn);
      if (order.status !== "ORDERED") throw errors.validation("Only a test that is waiting can be marked as collected or done.");
      const [procedure] = await procedureRepository.getProceduresForBill(actor.activeCampusId, [order.procedureId], conn);
      if (!procedure) throw errors.validation("The test was not found in the Procedure master.");
      if (!(await ipInvestigationRepository.markCollected(order.id, { userId: actor.id, sampleNote: data.sampleNote, rate: procedure.rate }, conn))) throw conflict();
      await audit(actor, conn, { eventType: "IP_INVESTIGATION_COLLECTED", entityId: order.id, summary: `${order.procedureCode} collected for ${order.ipNo}`, newValues: { admissionId: order.admissionId, rate: procedure.rate } });
      return { admissionId: order.admissionId };
    });
  },

  // The result (re-entered while the report is not approved).
  async enterResult(actor, orderId, input) {
    await requirePermission(actor, "IP.INVEST.RESULT.ADD");
    const data = resultSchema.parse(input);
    return withTransaction(async (conn) => {
      const order = await loadOrder(actor, orderId, conn);
      if (!["COLLECTED", "RESULTED"].includes(order.status)) throw errors.validation("A result can be entered once the sample is collected and until the report is approved.");
      if (!(await ipInvestigationRepository.saveResult(order.id, { userId: actor.id, resultText: data.resultText, flag: data.flag }, conn))) throw conflict();
      // The result text is clinical: the audit row records that it was entered and the flag, never the text.
      await audit(actor, conn, { eventType: order.status === "RESULTED" ? "IP_INVESTIGATION_RESULT_CHANGED" : "IP_INVESTIGATION_RESULTED", entityId: order.id, summary: `${order.procedureCode} result for ${order.ipNo}`, oldValues: { flag: order.resultFlag }, newValues: { admissionId: order.admissionId, flag: data.flag } });
      return { admissionId: order.admissionId };
    });
  },

  async approve(actor, orderId) {
    await requirePermission(actor, "IP.INVEST.APPROVE.ADD");
    return withTransaction(async (conn) => {
      const order = await loadOrder(actor, orderId, conn);
      if (order.status !== "RESULTED") throw errors.validation("Only a report with a result entered can be approved.");
      if (!(await ipInvestigationRepository.markApproved(order.id, { userId: actor.id }, conn))) throw conflict();
      await audit(actor, conn, { eventType: "IP_INVESTIGATION_APPROVED", entityId: order.id, summary: `${order.procedureCode} report approved for ${order.ipNo}`, newValues: { admissionId: order.admissionId, flag: order.resultFlag } });
      return { admissionId: order.admissionId };
    });
  },

  // The doctor has seen the approved report.
  async review(actor, orderId, input) {
    await requirePermission(actor, "IP.INVEST.REVIEW.ADD");
    const data = reviewSchema.parse(input ?? {});
    return withTransaction(async (conn) => {
      const order = await loadOrder(actor, orderId, conn);
      if (order.status !== "APPROVED" || order.reviewedAt) throw errors.validation("Only an approved report that was not reviewed yet can be reviewed.");
      if (!(await ipInvestigationRepository.markReviewed(order.id, { userId: actor.id, note: data.note }, conn))) throw conflict();
      await audit(actor, conn, { eventType: "IP_INVESTIGATION_REVIEWED", entityId: order.id, summary: `${order.procedureCode} report reviewed for ${order.ipNo}`, newValues: { admissionId: order.admissionId } });
      return { admissionId: order.admissionId };
    });
  },

  // Before the result only. A test already charged is no longer charged once cancelled.
  async cancel(actor, orderId, input) {
    await requirePermission(actor, "IP.INVEST.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const order = await loadOrder(actor, orderId, conn);
      if (!["ORDERED", "COLLECTED"].includes(order.status)) throw errors.validation("A test can only be cancelled before its result is entered.");
      if (!(await ipInvestigationRepository.markCancelled(order.id, { userId: actor.id, reason: data.reason }, conn))) throw conflict();
      await audit(actor, conn, { eventType: "IP_INVESTIGATION_CANCELLED", entityId: order.id, summary: `${order.procedureCode} cancelled for ${order.ipNo}`, oldValues: { status: order.status }, newValues: { admissionId: order.admissionId, reason: data.reason } });
      return { admissionId: order.admissionId };
    });
  },
};
