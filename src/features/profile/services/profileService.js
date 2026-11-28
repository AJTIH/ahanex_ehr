import "server-only";
import { getRequestContext } from "@/lib/auth/request-context";
import { withTransaction } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { auditService } from "@/services/auditService";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { requireProfileAccess } from "@/features/profile/services/profileAccess";
import { relativeRepository } from "@/features/profile/repositories/relativeRepository";
import { qualificationRepository, registrationRepository } from "@/features/profile/repositories/qualificationRepository";
import { experienceRepository } from "@/features/profile/repositories/experienceRepository";
import { masterChecker } from "@/features/profile/services/masterChecker";
import { LANGUAGE_CODES } from "@/features/profile/lib/profile-constants";
import { personIdSchema, saveContactSchema, saveLanguagesSchema, savePersonalSchema, saveVerificationSchema } from "@/features/profile/validations/profile-validation";

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";

async function audit(actor, conn, entry) {
  const { ip } = await getRequestContext();
  await auditService.record({ actorUserId: actor.id, campusId: actor.activeCampusId, ipAddress: ip, ...entry }, conn);
}

const idOrNull = (value) => (value === null || value === undefined ? null : Number(value));
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ---- how each stored row looks to the page (and to the comparisons below) ----

const emptyAddress = null;
const addressOf = (row) =>
  row ? { line1: row.line1, line2: row.line2 ?? null, pincode: row.pincode ?? null, stateId: idOrNull(row.state_id), districtId: idOrNull(row.district_id), localityId: idOrNull(row.locality_id) } : emptyAddress;
const addressFrom = (a) => (a ? { line1: a.line1, line2: a.line2 ?? null, pincode: a.pincode ?? null, stateId: idOrNull(a.stateId), districtId: idOrNull(a.districtId), localityId: idOrNull(a.localityId) } : null);

const personalOf = (row) => ({
  dateOfBirth: row?.date_of_birth ?? null,
  gender: row?.gender ?? null,
  maritalStatus: row?.marital_status ?? null,
  spouseOrGuardian: row?.spouse_or_guardian ?? null,
  bloodGroupId: idOrNull(row?.blood_group_id),
  religionId: idOrNull(row?.religion_id),
  nationalityId: idOrNull(row?.nationality_id),
  gradeId: idOrNull(row?.grade_id),
  isDoctor: Boolean(Number(row?.is_doctor ?? 0)),
  doctorTypeId: idOrNull(row?.doctor_type_id),
  noticePeriodDays: idOrNull(row?.notice_period_days),
  remarks: row?.remarks ?? null,
});

const languageOf = (row) => ({ code: row.language_code, otherName: row.other_name ?? null, canRead: Boolean(Number(row.can_read)), canWrite: Boolean(Number(row.can_write)), canSpeak: Boolean(Number(row.can_speak)) });
const orderOfCode = (code) => LANGUAGE_CODES.indexOf(code);
const byCode = (a, b) => orderOfCode(a.code) - orderOfCode(b.code);

const verificationOf = (row) => ({
  required: Boolean(Number(row?.required ?? 0)),
  status: row?.status ?? null,
  remarks: row?.remarks ?? null,
  secondLevelRequired: Boolean(Number(row?.second_level_required ?? 0)),
  secondLevelStatus: row?.second_level_status ?? null,
  secondLevelRemarks: row?.second_level_remarks ?? null,
});

// ---- master checks (Review Focus 5): see masterChecker.js ----

async function checkAddress(masters, address, stored) {
  if (!address) return;
  await masters.check("states", address.stateId, stored?.stateId, "Choose an active state.");
  await masters.check("districts", address.districtId, stored?.districtId, "Choose an active district.");
  await masters.check("localities", address.localityId, stored?.localityId, "Choose an active locality.");
  await masters.checkChild("districts", address.districtId, address.stateId, stored?.districtId, stored?.stateId, "Choose a district of the chosen state.");
  await masters.checkChild("localities", address.localityId, address.districtId, stored?.localityId, stored?.districtId, "Choose a locality of the chosen district.");
}

// ---- change sets for the audit row ----
// `valueKeys` may carry old and new values; `nameKeys` are personal data: only the field NAME is recorded, never the value.
function diff(current, next, valueKeys, nameKeys) {
  const changed = [];
  const oldValues = {};
  const newValues = {};
  for (const key of valueKeys) {
    if (sameValue(current[key], next[key])) continue;
    changed.push(key);
    oldValues[key] = current[key] ?? null;
    newValues[key] = next[key] ?? null;
  }
  for (const key of nameKeys) if (!sameValue(current[key], next[key])) changed.push(key);
  return { changed, oldValues, newValues: { ...newValues, changed } };
}

// Audit entity convention: entityType names the table whose PRIMARY KEY equals entityId. Personal ('person_profiles') and Verification
// ('person_verifications') are keyed by person_id; the Contact and Languages sections span rows of tables keyed by their own id
// (person_addresses, person_languages), so they are audited against 'persons' (id = personId) and the section is named in the summary.
const STALE = "This section was changed by someone else. Reload and try again.";

// Runs a save in one transaction. A deadlock or lock timeout means another save of the same person got there first: same answer as a stale token.
async function inTransaction(callback) {
  try {
    return await withTransaction(callback);
  } catch (error) {
    if (error?.code === "ER_LOCK_DEADLOCK" || error?.code === "ER_LOCK_WAIT_TIMEOUT") throw errors.conflict(STALE);
    throw error;
  }
}

// The token check shared by every save. Reads the section's token and refuses a stale one before anything is written.
async function currentToken(personId, section, expectedUpdatedAt, conn) {
  const token = (await profileRepository.getSectionToken(personId, section, conn)) ?? null;
  if ((expectedUpdatedAt ?? null) !== token) throw errors.conflict(STALE);
  return token;
}

export const profileService = {
  // One transaction (one snapshot) and the section tokens are read BEFORE the data, so a page never shows old data with a newer token:
  // an old token with newer data only makes the next save a harmless conflict.
  async get(actor, rawPersonId) {
    const personId = personIdSchema.parse(rawPersonId);
    return withTransaction(async (conn) => {
      const { person, term, canEdit } = await requireProfileAccess(actor, personId, VIEW, conn);
      const tokens = await profileRepository.listSectionTokens(personId, conn);
      const profile = await profileRepository.getProfileRow(personId, conn);
      const addresses = await profileRepository.listAddresses(personId, conn);
      const languages = await profileRepository.listLanguages(personId, conn);
      const verification = await profileRepository.getVerification(personId, conn);
      // The four repeating-row sections: every entry, removed ones too (the screen filters; each row carries its own token). Bounded by the repositories.
      const all = { includeInactive: true };
      const relatives = await relativeRepository.list(personId, all, conn);
      const qualifications = await qualificationRepository.list(personId, all, conn);
      const registrations = await registrationRepository.list(personId, all, conn);
      const experience = await experienceRepository.list(personId, all, conn);
      const addressOfKind = (kind) => addressOf(addresses.find((row) => row.kind === kind));
      return {
        person,
        term,
        canEdit,
        personal: { ...personalOf(profile), updatedAt: tokens.PERSONAL ?? null },
        contact: {
          mobileNo: person.mobile_no ?? null,
          email: person.email ?? null,
          phone: profile?.phone ?? null,
          secondaryPhone: profile?.secondary_phone ?? null,
          permanent: addressOfKind("PERMANENT"),
          present: addressOfKind("PRESENT"),
          updatedAt: tokens.CONTACT ?? null,
        },
        languages: { languages: languages.map(languageOf).sort(byCode), updatedAt: tokens.LANGUAGES ?? null },
        verification: { ...verificationOf(verification), updatedAt: tokens.VERIFICATION ?? null },
        relatives,
        qualifications,
        registrations,
        experience,
      };
    });
  },

  // For the employee screen: it changed persons.mobile_no / email, which the Contact section shows. Call it inside that transaction
  // (after the persons row is written) so a profile page loaded before the change is refused as stale instead of silently reverting it.
  async bumpContactToken(conn, personId, actor) {
    await profileRepository.bumpSection(personId, "CONTACT", actor.id, conn);
  },

  // The add-employee screen's first write of a profile, inside ITS transaction (employeeService.create): the personal details, the two phones,
  // the permanent and present address. No token check (the screen has just created or taken over the person). A blank value never replaces
  // what a rehired person already has stored. State and district of an address are DERIVED from its locality, never taken from the client.
  async createInitial(conn, actor, personId, data) {
    const masters = masterChecker(actor);
    const stored = await profileRepository.getProfileRow(personId, conn);
    const current = personalOf(stored);
    await masters.check("blood-groups", data.bloodGroupId, null, "Choose an active blood group.");
    await masters.check("religions", data.religionId, null, "Choose an active religion.");
    await masters.check("grades", data.gradeId, null, "Choose an active grade.");
    if (data.isDoctor) await masters.check("doctor-types", data.doctorTypeId, null, "Choose an active doctor type.");
    const pick = (next, old) => (next === null || next === undefined || next === "" ? old : next);
    const personal = {
      dateOfBirth: pick(data.dateOfBirth, current.dateOfBirth),
      gender: pick(data.gender, current.gender),
      maritalStatus: current.maritalStatus,
      spouseOrGuardian: current.spouseOrGuardian,
      bloodGroupId: pick(data.bloodGroupId, current.bloodGroupId),
      religionId: pick(data.religionId, current.religionId),
      nationalityId: current.nationalityId,
      gradeId: pick(data.gradeId, current.gradeId),
      isDoctor: data.isDoctor,
      doctorTypeId: data.isDoctor ? pick(data.doctorTypeId, current.doctorTypeId) : null,
      noticePeriodDays: current.noticePeriodDays,
      remarks: current.remarks,
    };
    await profileRepository.ensureProfileRow(personId, actor.id, conn);
    await profileRepository.updateProfilePersonal(personId, { ...personal, userId: actor.id }, conn);
    await profileRepository.updateProfilePhone(personId, { phone: pick(data.landline, stored?.phone ?? null), secondaryPhone: pick(data.secondaryPhone, stored?.secondary_phone ?? null), userId: actor.id }, conn);

    const kinds = [["PERMANENT", data.permanent]];
    kinds.push(["PRESENT", data.presentSameAsPermanent ? data.permanent : data.present]);
    for (const [kind, address] of kinds) {
      if (!address) continue;
      const chain = await profileRepository.getLocalityChain(address.localityId, actor.activeCampusId, conn);
      if (!chain) throw errors.validation("Choose an active locality.");
      await profileRepository.upsertAddress(personId, kind, { line1: address.line1, line2: address.line2 ?? null, pincode: address.pincode ?? chain.pincode ?? null, stateId: chain.state_id, districtId: chain.district_id, localityId: chain.locality_id, userId: actor.id }, conn);
    }
    await profileRepository.bumpSection(personId, "PERSONAL", actor.id, conn);
    await profileRepository.bumpSection(personId, "CONTACT", actor.id, conn);
    await audit(actor, conn, {
      eventType: stored ? "UPDATE" : "CREATE",
      entityType: "person_profiles",
      entityId: Number(personId),
      summary: "Profile: initial details entered with the new employee",
      newValues: { changed: ["personal", "contact", "addresses"] }, // field names only, never the personal values
    });
  },

  async savePersonal(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = savePersonalSchema.parse(input);
    return inTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, EDIT, conn);
      const current = personalOf(await profileRepository.getProfileRow(personId, conn));
      const token = await currentToken(personId, "PERSONAL", data.expectedUpdatedAt, conn);
      const next = { ...data };
      delete next.expectedUpdatedAt;

      const masters = masterChecker(actor);
      await masters.check("blood-groups", next.bloodGroupId, current.bloodGroupId, "Choose an active blood group.");
      await masters.check("religions", next.religionId, current.religionId, "Choose an active religion.");
      await masters.check("nationalities", next.nationalityId, current.nationalityId, "Choose an active nationality.");
      await masters.check("grades", next.gradeId, current.gradeId, "Choose an active grade.");
      if (next.isDoctor) await masters.check("doctor-types", next.doctorTypeId, current.doctorTypeId, "Choose an active doctor type.");
      else next.doctorTypeId = null; // a doctor type means nothing for someone who is not a doctor

      // Blood group is medical data and religion special personal data: audit rows are never scrubbed, so only the field NAMES are kept.
      const change = diff(current, next, ["gender", "maritalStatus", "nationalityId", "gradeId", "isDoctor", "doctorTypeId", "noticePeriodDays"], ["dateOfBirth", "bloodGroupId", "religionId", "spouseOrGuardian", "remarks"]);
      if (!change.changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "PERSONAL", token, conn, actor.id);
      await profileRepository.ensureProfileRow(personId, actor.id, conn);
      await profileRepository.updateProfilePersonal(personId, { ...next, userId: actor.id }, conn);
      await audit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "person_profiles",
        entityId: Number(personId),
        summary: "Profile: personal details saved",
        oldValues: change.oldValues,
        newValues: change.newValues,
      });
      return { updatedAt };
    });
  },

  async saveContact(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = saveContactSchema.parse(input);
    return inTransaction(async (conn) => {
      // Authorization first: nobody who may not edit this person can lock its row. Then the lock, persons -> token row (as the employee screen
      // does), so two saves cannot deadlock on the two locks. The locking read is a CURRENT read: it returns the committed mobile number and
      // e-mail even when an employee-screen transaction has just written them (a plain read here would still show the older snapshot).
      await requireProfileAccess(actor, personId, EDIT, conn);
      const person = await profileRepository.lockPerson(personId, conn);
      const profile = await profileRepository.getProfileRow(personId, conn);
      const addresses = await profileRepository.listAddresses(personId, conn);
      const token = await currentToken(personId, "CONTACT", data.expectedUpdatedAt, conn);

      const stored = { PERMANENT: addressOf(addresses.find((row) => row.kind === "PERMANENT")), PRESENT: addressOf(addresses.find((row) => row.kind === "PRESENT")) };
      const current = { mobileNo: person.mobile_no ?? null, email: person.email ?? null, phone: profile?.phone ?? null, secondaryPhone: profile?.secondary_phone ?? null, permanent: stored.PERMANENT, present: stored.PRESENT };

      // A missing or blank address leaves the stored one as it is (an address is never deleted); sameAsPermanent copies the result of this save.
      const permanent = addressFrom(data.permanent) ?? stored.PERMANENT;
      let present = addressFrom(data.present) ?? stored.PRESENT;
      if (data.sameAsPermanent) {
        if (!permanent) throw errors.validation("Enter the permanent address first.");
        present = { ...permanent };
      }
      const next = { mobileNo: data.mobileNo, email: data.email, phone: data.phone, secondaryPhone: data.secondaryPhone, permanent, present };

      const masters = masterChecker(actor);
      await checkAddress(masters, permanent, stored.PERMANENT);
      await checkAddress(masters, present, stored.PRESENT);

      // Contact data is personal: the audit records which fields changed, never their values.
      const changed = [];
      for (const key of ["mobileNo", "email", "phone", "secondaryPhone"]) if (!sameValue(current[key], next[key])) changed.push(key);
      const changedKinds = [];
      for (const [kind, key] of [["PERMANENT", "permanent"], ["PRESENT", "present"]]) {
        if (!next[key] || sameValue(current[key], next[key])) continue;
        changedKinds.push(kind);
        for (const field of Object.keys(next[key])) if (!sameValue(current[key]?.[field], next[key][field])) changed.push(`${key}.${field}`);
      }
      if (!changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "CONTACT", token, conn, actor.id);
      if (changed.includes("mobileNo") || changed.includes("email")) {
        await profileRepository.updatePersonContact(personId, { mobileNo: next.mobileNo, email: next.email, userId: actor.id }, conn);
      }
      if (changed.includes("phone") || changed.includes("secondaryPhone")) {
        await profileRepository.ensureProfileRow(personId, actor.id, conn);
        await profileRepository.updateProfilePhone(personId, { phone: next.phone, secondaryPhone: next.secondaryPhone, userId: actor.id }, conn);
      }
      for (const kind of changedKinds) {
        await profileRepository.upsertAddress(personId, kind, { ...next[kind.toLowerCase()], userId: actor.id }, conn);
      }
      await audit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "persons",
        entityId: Number(personId),
        summary: "Profile contact updated (contact details and addresses)",
        newValues: { changed },
      });
      return { updatedAt };
    });
  },

  async saveLanguages(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = saveLanguagesSchema.parse(input);
    return inTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, EDIT, conn);
      const current = (await profileRepository.listLanguages(personId, conn)).map(languageOf).sort(byCode);
      const token = await currentToken(personId, "LANGUAGES", data.expectedUpdatedAt, conn);

      // A language with nothing ticked is not a language the person knows: it is dropped. The name is kept only for OTHER.
      const next = data.languages
        .filter((row) => row.canRead || row.canWrite || row.canSpeak)
        .map((row) => ({ code: row.code, otherName: row.code === "OTHER" ? row.otherName : null, canRead: row.canRead, canWrite: row.canWrite, canSpeak: row.canSpeak }))
        .sort(byCode);

      const changed = LANGUAGE_CODES.filter((code) => !sameValue(current.find((row) => row.code === code), next.find((row) => row.code === code)));
      if (!changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "LANGUAGES", token, conn, actor.id);
      await profileRepository.deleteLanguages(personId, conn);
      for (const row of next) await profileRepository.insertLanguage(personId, { ...row, userId: actor.id }, conn);
      await audit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "persons",
        entityId: Number(personId),
        summary: "Profile languages updated",
        oldValues: { languages: current },
        newValues: { languages: next, changed },
      });
      return { updatedAt };
    });
  },

  async saveVerification(actor, rawPersonId, input) {
    const personId = personIdSchema.parse(rawPersonId);
    const data = saveVerificationSchema.parse(input);
    return inTransaction(async (conn) => {
      await requireProfileAccess(actor, personId, EDIT, conn);
      const current = verificationOf(await profileRepository.getVerification(personId, conn));
      const token = await currentToken(personId, "VERIFICATION", data.expectedUpdatedAt, conn);
      const next = { ...data };
      delete next.expectedUpdatedAt;

      const change = diff(current, next, ["required", "status", "secondLevelRequired", "secondLevelStatus"], ["remarks", "secondLevelRemarks"]);
      if (!change.changed.length) return { updatedAt: token };

      const updatedAt = await profileRepository.touchSection(personId, "VERIFICATION", token, conn, actor.id);
      await profileRepository.upsertVerification(personId, { ...next, userId: actor.id }, conn);
      await audit(actor, conn, {
        eventType: token === null ? "CREATE" : "UPDATE",
        entityType: "person_verifications",
        entityId: Number(personId),
        summary: "Profile: verification saved",
        oldValues: change.oldValues,
        newValues: change.newValues,
      });
      return { updatedAt };
    });
  },
};
