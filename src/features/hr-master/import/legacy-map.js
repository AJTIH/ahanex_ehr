// Where each CHAMS lookup master comes from in the legacy InteliQo database (medi_hrm). Verified against the live
// column lists on 2026-11-21. Plain data, no I/O. Every name here is a fixed identifier (never request input).
//   table / idCol / nameCol   the legacy list
//   parentKey / parentCol     the parent master and the legacy column that points to it
//   extraCol                  one extra text column (the PIN code of a locality)
//   usage                     employee-side columns that reference the list; used to count "used by employees"

export const LEGACY_MAP = {
  salutations: { table: "hrm_salutation", idCol: "sa_code", nameCol: "sal_name", usage: [{ table: "hrm_emp_master", column: "em_salutation" }] },
  "blood-groups": {
    table: "bloodgroup", idCol: "group_slno", nameCol: "group_name",
    usage: [{ table: "hrm_emp_master", column: "blood_slno" }, { table: "hrm_emp_personal", column: "em_bloodgroup" }],
  },
  religions: {
    table: "hrm_religion", idCol: "relg_slno", nameCol: "relg_name",
    usage: [{ table: "hrm_emp_master", column: "hrm_religion" }, { table: "hrm_emp_personal", column: "em_religion" }],
  },
  nationalities: { table: "hrm_nation", idCol: "nat_slno", nameCol: "nat_name", usage: [{ table: "hrm_emp_personal", column: "em_nationality" }] },
  states: { table: "hrm_state", idCol: "state_slno", nameCol: "state_name", parentKey: "nationalities", parentCol: "state_nat_slno", usage: [] },
  districts: { table: "hrm_district", idCol: "dist_slno", nameCol: "dist_name", parentKey: "states", parentCol: "dist_state_slno", usage: [] },
  localities: {
    table: "hrm_region", idCol: "reg_slno", nameCol: "reg_name", parentKey: "districts", parentCol: "reg_dist_slno", extraCol: "reg_pincode",
    usage: [
      { table: "hrm_emp_master", column: "em_region" }, { table: "hrm_emp_master", column: "hrm_region2" },
      { table: "hrm_emp_personal", column: "em_region" }, { table: "hrm_emp_personal", column: "hrm_region2" },
    ],
  },
  "education-levels": { table: "hrm_mast_education", idCol: "edu_slno", nameCol: "edu_desc", usage: [{ table: "hrm_emp_qual", column: "em_education" }] },
  qualifications: { table: "hrm_qualification", idCol: "qual_slno", nameCol: "qual_name", usage: [] }, // no employee reference found: every row is "review"
  courses: {
    table: "hrm_mast_course", idCol: "cour_slno", nameCol: "cour_desc", parentKey: "education-levels", parentCol: "edu_slno",
    usage: [{ table: "hrm_emp_qual", column: "em_course" }],
  },
  // The source table is decided by the extractor (see SPECIALIZATION_CANDIDATES); imported flat, no course parent.
  specializations: { table: null, idCol: null, nameCol: null, usage: [{ table: "hrm_emp_qual", column: "em_specialization" }] },
  boards: { table: "hrm_board", idCol: "board_slno", nameCol: "board_name", usage: [{ table: "hrm_emp_qual", column: "em_board" }] },
  universities: { table: "hrm_university", idCol: "unver_slno", nameCol: "unver_name", usage: [{ table: "hrm_emp_qual", column: "em_univ_institute" }] },
  "registration-councils": {
    table: "hrm_emp_registrationtype", idCol: "reg_id", nameCol: "registration_name", usage: [{ table: "hrm_emp_qual", column: "em_reg_type" }],
  },
  banks: { table: "bank_master", idCol: "bankmast_slno", nameCol: "bankmast_name", usage: [{ table: "hrm_emp_personal", column: "em_bank" }] },
  grades: { table: "grade", idCol: "grade_slno", nameCol: "grade_desc", usage: [{ table: "hrm_emp_pfesi", column: "em_grade" }] },
  "doctor-types": { table: "doctor_type", idCol: "doctype_slno", nameCol: "doctype_desc", usage: [{ table: "hrm_emp_master", column: "em_doc_type" }] },
  "staff-groups": { table: "institution_type", idCol: "inst_slno", nameCol: "inst_emp_type", usage: [{ table: "hrm_emp_master", column: "em_institution_type" }] },
};

// Parents before children, so a child can look its parent up.
export const LOAD_ORDER = [
  "nationalities", "states", "districts", "localities",
  "education-levels", "courses",
  "salutations", "blood-groups", "religions", "qualifications", "specializations", "boards", "universities",
  "registration-councils", "banks", "grades", "doctor-types", "staff-groups",
];

// Two legacy specialization lists exist; the extractor uses the one that contains every id employees reference.
export const SPECIALIZATION_CANDIDATES = [
  { table: "hrm_specialized", idCol: "spec_slno", nameCol: "spec_name" },
  { table: "hrm_mast_specializtion", idCol: "spec_slno", nameCol: "spec_desc" },
];
