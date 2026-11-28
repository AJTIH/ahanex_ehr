// The SELECT statements of the list extraction (legacy medi_hrm): qualifications with their registrations, experience, relatives. Fixed text only,
// each checked by assertSelectOnly() before it runs and in the unit test. Dates are returned as 'YYYY-MM-DD' text. The salary column of the experience
// table is deliberately NOT selected (owner decision: no previous salary).
const D = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

export const QUALIFICATION_SQL = `SELECT em_id, em_education, em_course, em_specialization, em_univ_institute, em_board, em_year, em_mark_grade, pass_fail,
       em_reg_type, em_reg_no, ${D("em_exp_date")} AS exp_date, em_chellan, ${D("em_chellan_exp_date")} AS chellan_exp_date
  FROM hrm_emp_qual ORDER BY emqual_slno`;

export const EXPERIENCE_SQL = `SELECT em_id, em_institution, is_tmch, em_designation, ${D("em_from")} AS from_on, ${D("em_to")} AS to_on
  FROM hrm_emp_exp ORDER BY emexp_slno`;

export const RELATIVE_SQL = `SELECT employee_id AS em_id, relation_number, mrd_number, patient_name, patient_sex, patient_age, patient_address1, patient_address2, patient_mob
  FROM hrm_emp_family_details ORDER BY details_slno`;

export const ALL_LIST_QUERIES = [QUALIFICATION_SQL, EXPERIENCE_SQL, RELATIVE_SQL];
