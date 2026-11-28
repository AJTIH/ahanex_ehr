// The SELECT statements of the profile extraction (legacy medi_hrm). Fixed text only: no request value ever reaches them, and each one is
// checked by assertSelectOnly() before it runs and in the unit test. Dates are returned as 'YYYY-MM-DD' text.
const D = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

export const PROFILE_MASTER_SQL = `SELECT m.em_id, m.em_salutation, m.em_gender, ${D("m.em_dob")} AS dob, m.em_phone, m.hrm_religion, m.blood_slno,
       m.addressPermnt1, m.addressPermnt2, m.hrm_pin1, m.em_region, m.addressPresent1, m.addressPresent2, m.hrm_pin2, m.hrm_region2,
       DATE_FORMAT(m.update_date, '%Y-%m-%d %H:%i:%s') AS update_date
  FROM hrm_emp_master m`;

export const PROFILE_LANGUAGES_SQL = `SELECT em_id, malayalam_read, malayalam_write, malayalam_speak, hindi_read, hindi_write, hindi_speak,
       english_read, english_write, english_speak, tamil_read, tamil_write, tamil_speak, arabic_read, arabic_write, arabic_speak
  FROM hrm_emp_languages_known`;

export const SALUTATION_SQL = "SELECT sa_code, sal_gender FROM hrm_salutation";

export const ALL_PROFILE_QUERIES = [PROFILE_MASTER_SQL, PROFILE_LANGUAGES_SQL, SALUTATION_SQL];
