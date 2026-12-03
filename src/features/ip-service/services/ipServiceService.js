import "server-only";
import { hasPermission, requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { AppError, errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { fromPaise, rateInRange, toPaise } from "@/features/billing/rules/bill-rules";
import { discountOf } from "@/features/ip-room-rent/rules/rent-rules";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import * as procedureRepository from "@/features/procedure/repositories/procedureRepository";
import * as ipServiceRepository from "@/features/ip-service/repositories/ipServiceRepository";
import { cancelSchema, discountSchema, entrySchema, orderSchema, settingsSchema } from "@/features/ip-service/validations/service-validation";

// The one owner of IP service orders and service entries. A service is ordered by a doctor or a department and entered when it is performed (or entered
// directly, when the hospital allows that); the entry is the charge IP billing reads. Rates follow the Procedure master: a line's rate stays between the
// procedure's lowest and highest, and the amount is worked out here. Nothing is edited or deleted: a discount and a cancellation carry their reason.
// Order inside every write: permission -> validate -> business rules -> one transaction (rows + audit).

const notFound = () => new AppError("Admission not found.", { code: "ADMISSION_NOT_FOUND", status: 404 });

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

const allowDirectOf = async (campusId) => (await ipServiceRepository.getSettings(campusId))?.allowDirect ?? true;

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

  // One admission: its orders, its services with the totals, what the user may do, and the pickers of the forms.
  async forAdmission(actor, admissionId) {
    await requirePermission(actor, "IP.SERVICE.VIEW");
    const admission = await loadAdmission(actor, admissionId);
    const [orders, entries, allowDirect] = await Promise.all([ipServiceRepository.listOrders(admission.id), ipServiceRepository.listEntries(admission.id), allowDirectOf(actor.activeCampusId)]);
    const standing = admission.status === "ADMITTED";
    const canOrder = standing && hasPermission(actor, "IP.SERVICE.ORDER.ADD");
    const canPerform = standing && hasPermission(actor, "IP.SERVICE.ADD");
    const active = entries.filter((e) => e.status === "ACTIVE");
    const sum = (key) => fromPaise(active.reduce((t, e) => t + toPaise(e[key]), 0));
    const pickers = canOrder || canPerform ? await this.pickers(actor) : null;
    return {
      admission: { id: admission.id, ipNo: admission.ipNo, status: admission.status },
      orders,
      entries,
      totals: { gross: sum("amount"), discount: sum("discountAmount"), net: sum("netAmount") },
      allowDirect,
      rights: { order: canOrder, perform: canPerform, direct: canPerform && allowDirect, discount: hasPermission(actor, "IP.SERVICE.EDIT"), cancel: hasPermission(actor, "IP.SERVICE.CANCEL.ADD") },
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

    let performedAt = new Date();
    if (data.performedDate) {
      performedAt = new Date(`${data.performedDate}T${data.performedTime}:00+05:30`);
      if (Number.isNaN(performedAt.getTime())) throw errors.validation("Enter a valid date and time.");
      if (performedAt.getTime() > Date.now() + 5 * 60 * 1000) throw errors.validation("The time cannot be in the future.");
      if (performedAt.getTime() < new Date(admission.admittedAt).getTime()) throw errors.validation("The time cannot be before the admission.");
    }

    // The department and the doctor come from the browser: they must be active ones of this campus.
    if (data.departmentId !== null && !(await ipServiceRepository.listDepartments(actor.activeCampusId)).some((d) => d.id === data.departmentId)) throw errors.validation("Choose an active department of this campus.");
    if (data.doctorId !== null && !(await doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true })).some((d) => d.id === data.doctorId)) throw errors.validation("Choose an active doctor of this campus.");

    return withTransaction(async (conn) => {
      const procedure = await loadProcedure(actor, data.procedureId, conn);
      if (!rateInRange(data.rate, procedure.minAmount, procedure.maxAmount)) throw errors.validation(`${procedure.name}: the rate must be between ${formatRupees(procedure.minAmount)} and ${formatRupees(procedure.maxAmount)}.`);
      if (data.orderId !== null) {
        const order = await ipServiceRepository.getOrderForUpdate(data.orderId, conn);
        if (!order || order.campusId !== Number(actor.activeCampusId) || order.admissionId !== admission.id) throw errors.validation("That order is not this admission's.");
        if (order.procedureId !== procedure.id) throw errors.validation("The service does not match the order.");
        if (!(await ipServiceRepository.moveOrder(order.id, "ORDERED", "PERFORMED", {}, conn))) throw errors.conflict("That order was just handled by someone else.");
      }
      const amount = fromPaise(toPaise(data.rate) * data.quantity);
      const id = await ipServiceRepository.insertEntry(
        { campusId: actor.activeCampusId, admissionId: admission.id, orderId: data.orderId, performedAt: toDatetime(performedAt), procedureId: procedure.id, procedureCode: procedure.code, procedureName: procedure.name, groupName: procedure.groupName, categoryName: procedure.categoryName, departmentId: data.departmentId, doctorId: data.doctorId, quantity: data.quantity, rate: data.rate, amount, performedBy: data.performedBy, remarks: data.remarks, createdBy: actor.id },
        conn,
      );
      await audit(actor, conn, { eventType: "IP_SERVICE_ENTERED", entityId: id, summary: `Service ${procedure.code} entered for ${admission.ipNo}`, newValues: { admissionId: admission.id, orderId: data.orderId, procedureId: procedure.id, quantity: data.quantity, amount } });
      return { id, amount };
    });
  },

  // Cancels a service line (with a reason). The order it fulfilled, if any, is waiting again so the service can be entered correctly.
  async cancelEntry(actor, entryId, input) {
    await requirePermission(actor, "IP.SERVICE.CANCEL.ADD");
    const data = cancelSchema.parse(input);
    return withTransaction(async (conn) => {
      const entry = await ipServiceRepository.getEntryForUpdate(Number(entryId), conn);
      if (!entry || entry.campusId !== Number(actor.activeCampusId)) throw errors.validation("Service line not found.");
      if (!(await ipServiceRepository.cancelEntry(entry.id, { userId: actor.id, reason: data.reason }, conn))) throw errors.validation("This line is already cancelled.");
      if (entry.orderId !== null) await ipServiceRepository.moveOrder(entry.orderId, "PERFORMED", "ORDERED", {}, conn);
      await audit(actor, conn, { eventType: "IP_SERVICE_CANCELLED", entityId: entry.id, summary: `Service line ${entry.procedureCode} cancelled`, newValues: { admissionId: entry.admissionId, amount: entry.netAmount, reason: data.reason, orderReopened: entry.orderId !== null } });
      return { admissionId: entry.admissionId };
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
