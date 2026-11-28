import "server-only";
import * as creditRepository from "@/features/leave-balance/repositories/leaveCreditRepository";
import * as employmentRepository from "@/features/employee/repositories/employmentRepository";
import * as leaveTypeRepository from "@/features/leave-type/repositories/leaveTypeRepository";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { creditModeText } from "@/features/leave-balance/constants/ledger-text";

// What an employee sees of their own leave (dashboard card, profile section): one card per allowed leave type, as decimal text.
// A thin read on top of leaveLedgerService.getEmployee, which owns the authorization (an employee reads their own record without
// any right; anyone else needs HR.LEAVE.VIEW in scope, otherwise FORBIDDEN) and the sums; nothing is re-derived here.
//
// Two things are added: the cards' shape, and the gender filter. The ledger service's `allowed` list ignores a leave type's gender
// restriction (FEMALE | MALE), so a type restricted to the other gender is dropped here. The person's gender is read ONLY for that
// comparison; the gender (and the ESI flag, which is never read) is never returned, logged or put in an error.

const QUOTA_MODES = new Set(["MONTHLY", "ON_COMPLETION", "YEARLY"]);
const NO_QUOTA_NOTE = "Allowed, no monthly credit";

// Only quota types carry figures. A type with no quota (NONE, PER_OCCASION) is "Allowed": no balance, credited or used is shown.
function cardOf(type) {
  const quota = QUOTA_MODES.has(type.creditMode);
  let note = null;
  if (!quota) note = type.creditMode === "PER_OCCASION" ? creditModeText("PER_OCCASION", type.daysPerYear) : NO_QUOTA_NOTE;
  return {
    leaveTypeId: type.leaveTypeId,
    code: type.code,
    name: type.name,
    balance: quota ? type.balance : null,
    credited: quota ? type.credited : null,
    used: quota ? type.used : null,
    quota,
    note,
  };
}

// Drops the types restricted to a gender the person does not have (a missing or OTHER gender sees no restricted type), and the
// doctors-only types (e.g. Conference Leave) of a person who is not marked as a doctor on the profile. Each lookup runs only when an
// allowed type needs it.
async function visibleTypes(actor, personId, allowed) {
  if (allowed.length === 0) return allowed;
  const rows = await leaveTypeRepository.listActive(actor.activeCampusId);
  const restriction = new Map(rows.map((row) => [Number(row.id), row.gender_restriction]));
  const doctorsOnly = new Set(rows.filter((row) => Number(row.doctors_only) === 1).map((row) => Number(row.id)));
  const genderRestricted = (type) => restriction.get(type.leaveTypeId) === "FEMALE" || restriction.get(type.leaveTypeId) === "MALE";
  const needsGender = allowed.some(genderRestricted);
  const needsDoctor = allowed.some((type) => doctorsOnly.has(type.leaveTypeId));
  if (!needsGender && !needsDoctor) return allowed;
  const gender = needsGender ? (await creditRepository.getPersonFlags(personId)).gender : null;
  const isDoctor = needsDoctor ? await creditRepository.getPersonIsDoctor(personId) : false;
  return allowed.filter((type) => {
    if (doctorsOnly.has(type.leaveTypeId) && !isDoctor) return false;
    return genderRestricted(type) ? restriction.get(type.leaveTypeId) === gender : true;
  });
}

async function build(actor, data, personId) {
  const allowed = await visibleTypes(actor, personId, data.allowed);
  return { employmentId: Number(data.header.employmentId), empNo: data.header.empNo, cards: allowed.map(cardOf) };
}

const readLedger = (actor, employmentId) => leaveLedgerService.getEmployee(actor, employmentId, { pageSize: 1 }); // the ledger page itself is not used

export const leaveBalanceReadService = {
  // The signed-in person's own leave: null when the login is not linked to a person or the person has no live employment (an
  // employment that has not ended). No right is needed for one's own record.
  async getMyBalances(actor) {
    if (!actor || actor.personId == null) return null;
    const latest = await employmentRepository.findLatestEmployment(actor.personId);
    if (!latest || latest.ended_on) return null;
    try {
      return await build(actor, await readLedger(actor, Number(latest.id)), actor.personId);
    } catch (error) {
      if (error?.code === "NOT_FOUND") return null; // an employment of another campus than the one the user is working in
      throw error;
    }
  },

  // One employee's leave (the profile section): the person themselves, or HR.LEAVE.VIEW covering the record; otherwise FORBIDDEN
  // (the caller treats it as "no section"). null when the employment does not exist.
  async getForEmployee(actor, employmentId) {
    const data = await readLedger(actor, employmentId);
    const employment = await employmentRepository.getEmployment(Number(data.header.employmentId));
    if (!employment) return null;
    return build(actor, data, Number(employment.person_id));
  },
};
