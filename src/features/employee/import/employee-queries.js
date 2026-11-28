// The SELECT statements of the employee extraction (legacy medi_hrm). Fixed text only: no request value ever reaches them, and each
// one is checked by assertSelectOnly() before it runs and in the unit test. Dates are returned as 'YYYY-MM-DD' text.
const D = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

export const MASTER_SQL = `SELECT m.em_id, m.em_no, m.em_name, m.em_mobile, m.em_email, m.em_status,
       ${D("m.em_doj")} AS doj, ${D("m.actual_doj")} AS actual_doj, ${D("m.em_retirement_date")} AS retirement_date,
       ${D("m.em_contract_end_date")} AS contract_end, ${D("m.em_prob_end_date")} AS prob_end, ${D("m.em_conf_end_date")} AS conf_end,
       m.probation_status, m.em_category, b.branch_name AS branch, m.em_department AS dept_id, m.em_dept_section AS sect_id,
       m.em_designation AS desg_id, m.em_institution_type AS institution_type_id,
       m.resign_status, ${D("m.resign_date")} AS resign_date, m.unauthorized_absent_status AS absent_status,
       ${D("m.unauthorised_absent_date")} AS absent_date, ${D("m.em_dob")} AS dob
  FROM hrm_emp_master m LEFT JOIN hrm_branch b ON b.branch_slno = m.em_branch`;

export const CONTRACTS_SQL = `SELECT em_id, em_no, ${D("em_cont_start")} AS s, ${D("em_cont_end")} AS e FROM hrm_emp_contract_detl`;
export const LOGS_SQL = `SELECT em_id, em_no, ${D("em_doj")} AS doj FROM hrm_emplog_contract`;
export const INACTIVE_SQL = `SELECT em_id, ${D("resign_date")} AS resign_date, resign_status, ${D("unauthorised_absent_date")} AS absent_date FROM hrm_inactive_employee_details ORDER BY inactive_slno`;

// Daily data that carries both the person (emp_id) and the number in force (em_no): table, date column (verified 2026-11-21).
export const ACTIVITY_SOURCES = [
  { source: "punch_master", table: "punch_master", date: "duty_day" },
  { source: "hrm_duty_plan", table: "hrm_duty_plan", date: "duty_day" },
  { source: "doctor_dutyplan", table: "doctor_dutyplan", date: "duty_day" },
  { source: "hrm_emp_wage_log", table: "hrm_emp_wage_log", date: "changed_date" },
  { source: "hrm_halfdayrequest", table: "hrm_halfdayrequest", date: "leavedate" },
];

const ident = (value) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error(`Unsafe identifier: ${value}`);
  return `\`${value}\``;
};

export const activitySql = ({ table, date }) =>
  `SELECT emp_id, em_no, ${D(`MIN(CASE WHEN ${ident(date)} >= '1900-01-01' THEN ${ident(date)} END)`)} AS f, ${D(`MAX(CASE WHEN ${ident(date)} >= '1900-01-01' THEN ${ident(date)} END)`)} AS l FROM ${ident(table)} WHERE emp_id IS NOT NULL AND em_no IS NOT NULL GROUP BY emp_id, em_no`;

export const ALL_EMPLOYEE_QUERIES = [MASTER_SQL, CONTRACTS_SQL, LOGS_SQL, INACTIVE_SQL, ...ACTIVITY_SOURCES.map(activitySql)];

// Legacy zero dates and nonsense years become "no date".
export const cleanDay = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "1900-01-01" ? value : null);
