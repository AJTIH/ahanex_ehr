import "server-only";
import { createListService } from "@/features/profile/services/listSectionService";
import { masterChecker } from "@/features/profile/services/masterChecker";
import { qualificationRepository, registrationRepository } from "@/features/profile/repositories/qualificationRepository";
import { qualificationSchema, qualificationUpdateSchema, registrationSchema, registrationUpdateSchema } from "@/features/profile/validations/list-validation";

// Master values are active-or-unchanged: a value deactivated since still saves as it is, a different inactive one is refused.
// The masters define a course under ONE education level, but the specialization list is one flat list for the campus (it is not tied
// to a course), so only level -> course is checked as a chain.
const qualifications = createListService({
  repository: qualificationRepository,
  entityType: "person_qualifications",
  noun: "qualification",
  addSchema: qualificationSchema,
  updateSchema: qualificationUpdateSchema,
  fieldKeys: ["educationLevelId", "courseId", "specializationId", "boardId", "universityId", "year", "markOrGrade", "passFail"],
  async prepare({ actor, data, stored }) {
    const masters = masterChecker(actor);
    await masters.check("education-levels", data.educationLevelId, stored?.educationLevelId, "Choose an active education level.");
    await masters.check("courses", data.courseId, stored?.courseId, "Choose an active course.");
    await masters.checkChild("courses", data.courseId, data.educationLevelId, stored?.courseId, stored?.educationLevelId, "Choose a course of the chosen education level.");
    await masters.check("specializations", data.specializationId, stored?.specializationId, "Choose an active specialization.");
    await masters.check("boards", data.boardId, stored?.boardId, "Choose an active board.");
    await masters.check("universities", data.universityId, stored?.universityId, "Choose an active university.");
    return {};
  },
});

// A registration number is an identifier: the audit row records that it changed, never the number.
const registrations = createListService({
  repository: registrationRepository,
  entityType: "person_registrations",
  noun: "registration",
  addSchema: registrationSchema,
  updateSchema: registrationUpdateSchema,
  fieldKeys: ["registrationCouncilId", "registrationNo", "validUntil", "renewalChallanNo", "renewalValidUntil"],
  duplicateMessage: "This registration is already listed for this person.",
  async prepare({ actor, data, stored }) {
    await masterChecker(actor).check("registration-councils", data.registrationCouncilId, stored?.registrationCouncilId, "Choose an active registration council.");
    return {};
  },
});

export const qualificationService = {
  listQualifications: qualifications.list,
  addQualification: qualifications.add,
  updateQualification: qualifications.update,
  deactivateQualification: qualifications.deactivate,
  reactivateQualification: qualifications.reactivate,
  listRegistrations: registrations.list,
  addRegistration: registrations.add,
  updateRegistration: registrations.update,
  deactivateRegistration: registrations.deactivate,
  reactivateRegistration: registrations.reactivate,
};
