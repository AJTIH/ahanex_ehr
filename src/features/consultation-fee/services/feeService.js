import "server-only";
import { requirePermission } from "@/lib/auth/authorization";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors, isDuplicateEntryError } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import { CLINIC_MASTERS } from "@/features/clinic-master/constants/clinic-masters";
import * as clinicMasterRepository from "@/features/clinic-master/repositories/clinicMasterRepository";
import * as doctorRepository from "@/features/doctor/repositories/doctorRepository";
import { FEE_TYPES } from "@/features/consultation-fee/constants/fee-constants";
import * as feeRepository from "@/features/consultation-fee/repositories/feeRepository";
import { feeStateMap, resolveFee, todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { feeFilterSchema, setFeeSchema } from "@/features/consultation-fee/validations/fee-validation";

// The one owner of consultation_fees. A fee row is never edited or deleted: setting a fee adds a row that starts on its date, and
// the older row stays as history. Order inside the write: permission -> validate -> business rules -> one transaction (write + audit).

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, entityType: "consultation_fees", ...entry }, conn);
}

export const feeService = {
  // The fee rows (newest first inside each fee type), each marked CURRENT / SCHEDULED / SUPERSEDED as of today.
  async list(actor, input = {}) {
    await requirePermission(actor, "CLINIC.FEE.VIEW");
    const { feeType } = feeFilterSchema.parse(input);
    const rows = await feeRepository.listFees(actor.activeCampusId, { feeType: feeType ?? null });
    const today = todayInClinic();
    const states = feeStateMap(rows, today);
    return { items: rows.map((r) => ({ ...r, state: states.get(r.id) })), today, feeType: feeType ?? null };
  },

  // The choices on the form: active doctors and active patient categories of this campus (plain id + name).
  async formOptions(actor) {
    await requirePermission(actor, "CLINIC.FEE.ADD");
    const [doctors, categories] = await Promise.all([
      doctorRepository.listDoctors(actor.activeCampusId, { activeOnly: true }),
      clinicMasterRepository.listRows(CLINIC_MASTERS["patient-categories"], actor.activeCampusId),
    ]);
    return {
      doctors: doctors.map((d) => ({ id: d.id, name: d.fullName })),
      categories: categories.filter((c) => Number(c.is_active)).map((c) => ({ id: Number(c.id), name: c.name })),
    };
  },

  // Sets a fee from a date. Not before today: an earlier date would quietly change what the clinic would have charged.
  async set(actor, input) {
    await requirePermission(actor, "CLINIC.FEE.ADD");
    const data = setFeeSchema.parse(input);
    if (data.effectiveFrom < todayInClinic()) throw errors.validation("The fee cannot start before today.");

    if (data.doctorId !== null) {
      const doctor = await doctorRepository.getDoctor(data.doctorId);
      if (!doctor || doctor.campusId !== Number(actor.activeCampusId) || !doctor.isActive) throw errors.validation("Choose a doctor who is in use.");
    }
    if (data.categoryId !== null) {
      const category = await clinicMasterRepository.getRow(CLINIC_MASTERS["patient-categories"], data.categoryId);
      if (!category || Number(category.campus_id) !== Number(actor.activeCampusId) || !Number(category.is_active)) throw errors.validation("Choose a patient category that is in use.");
    }
    const sameDay = await feeRepository.findSameScopeAndDate(actor.activeCampusId, data);
    if (sameDay) throw errors.conflict("A fee for this doctor and category already starts on that date. Choose another date.");

    try {
      return await withTransaction(async (conn) => {
        const id = await feeRepository.insertFee({ ...data, campusId: actor.activeCampusId, createdBy: actor.id }, conn);
        await audit(actor, conn, {
          eventType: "FEE_SET",
          entityId: id,
          summary: `${FEE_TYPES[data.feeType].short} fee set from ${data.effectiveFrom}`,
          newValues: { feeType: data.feeType, doctorId: data.doctorId, categoryId: data.categoryId, amount: data.amount, effectiveFrom: data.effectiveFrom },
        });
        return { id };
      });
    } catch (error) {
      if (isDuplicateEntryError(error)) throw errors.conflict("A fee for this doctor and category already starts on that date. Choose another date.");
      throw error;
    }
  },

  // For the booking service, inside its own transaction: the amount that applies on `onDate` for this fee type, doctor and patient
  // category ("300.00"). Refuses with a plain message when no fee has been set, so a missing fee is never charged as 0 by accident.
  async quote(conn, { campusId, feeType, doctorId = null, categoryId, onDate }) {
    const rows = await feeRepository.listCandidates(campusId, { feeType, doctorId: feeType === "REGISTRATION" ? null : doctorId, categoryId, onDate }, conn);
    const row = resolveFee(rows, { feeType, doctorId, categoryId, onDate });
    if (!row) throw errors.validation(`No ${FEE_TYPES[feeType].label.toLowerCase()} is set for this ${feeType === "REGISTRATION" ? "patient category" : "doctor and patient category"}. Ask an administrator to set it.`);
    return { amount: row.amount, feeId: row.id };
  },
};
