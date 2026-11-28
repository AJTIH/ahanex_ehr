// The SELECT statements of the sensitive (statutory + bank) profile import from the legacy medi_hrm (PRODUCTION). Fixed text only: no request
// value ever reaches them; each one is checked by assertSelectOnly() before it runs and in the unit test. Design:
// doc/plan/design-hrm-profile-import-sensitive.md ("Owner decisions and findings 2026-11-22"): Aadhaar, NPS, LWF, licence and the bank
// branch are NOT read at all.

// Column lists are built from SHOW COLUMNS output, filtered through these whitelists, so a column that does not exist in this snapshot is
// left out instead of failing, and nothing but a whitelisted name can ever reach the statement text.
export const PERSONAL_REQUIRED = ["em_id", "em_pan_no", "em_bank", "em_account_no", "em_ifsc"];
export const PERSONAL_OPTIONAL = ["em_passport_no", "salarytype"];
export const PFESI_REQUIRED = ["em_id", "em_pf_status", "em_pf_no", "em_uan_no", "em_esi_status", "em_esi_no"];

export const PERSONAL_COLUMNS_SQL = "SHOW COLUMNS FROM hrm_emp_personal";
export const PFESI_COLUMNS_SQL = "SHOW COLUMNS FROM hrm_emp_pfesi";
export const BANK_SQL = "SELECT bank_slno, bank_mastname, bank_name, bank_ifsc, bank_status FROM hrm_bank";

function build(table, required, optional, available) {
  const have = new Set((available ?? []).map((name) => String(name)));
  const missing = required.filter((name) => !have.has(name));
  if (missing.length) throw Object.assign(new Error(`${table} lacks required column(s): ${missing.join(", ")}`), { safe: true });
  const columns = [...required, ...optional.filter((name) => have.has(name))];
  return { sql: `SELECT ${columns.join(", ")} FROM ${table}`, columns };
}

export const personalQuery = (available) => build("hrm_emp_personal", PERSONAL_REQUIRED, PERSONAL_OPTIONAL, available);
export const pfesiQuery = (available) => build("hrm_emp_pfesi", PFESI_REQUIRED, [], available);

// Every statement shape, for the unit test (the two column-dependent ones are built from the full whitelist).
export const ALL_SENSITIVE_QUERIES = [
  PERSONAL_COLUMNS_SQL,
  PFESI_COLUMNS_SQL,
  BANK_SQL,
  personalQuery([...PERSONAL_REQUIRED, ...PERSONAL_OPTIONAL]).sql,
  pfesiQuery(PFESI_REQUIRED).sql,
];
