import "server-only";
import { createRowRepository } from "@/features/profile/repositories/listRepository";

export const qualificationRepository = createRowRepository({
  table: "person_qualifications",
  fields: [
    { key: "educationLevelId", column: "education_level_id", type: "id" },
    { key: "courseId", column: "course_id", type: "id" },
    { key: "specializationId", column: "specialization_id", type: "id" },
    { key: "boardId", column: "board_id", type: "id" },
    { key: "universityId", column: "university_id", type: "id" },
    { key: "year", column: "year", type: "int" },
    { key: "markOrGrade", column: "mark_or_grade", type: "text" },
    { key: "passFail", column: "pass_fail", type: "enum" },
  ],
  orderBy: "year DESC, id",
});

export const registrationRepository = createRowRepository({
  table: "person_registrations",
  fields: [
    { key: "registrationCouncilId", column: "registration_council_id", type: "id" },
    { key: "registrationNo", column: "registration_no", type: "text" },
    { key: "validUntil", column: "valid_until", type: "date" },
    { key: "renewalChallanNo", column: "renewal_challan_no", type: "text" },
    { key: "renewalValidUntil", column: "renewal_valid_until", type: "date" },
  ],
});
