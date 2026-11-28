// Enums, policy keys, defaults and reason codes of the leave credits and balances feature. No I/O.
// The policy keys are the `app_settings` keys seeded by migration 0073; the enum values are the stored strings.

// Per leave type: when does unused leave lapse (setting S1).
export const YEAR_BASIS = { COMMON_DATE: "COMMON_DATE", SERVICE_YEAR: "SERVICE_YEAR" };

// S2 - what happens to the leave year when an employee's category changes.
export const CATEGORY_CHANGE_YEAR = ["RESTART", "CONTINUE"];

// S3 - what happens to the old balance at that change.
export const CATEGORY_CHANGE_BALANCE = ["HR_DECIDES", "CARRY_ALL", "LAPSE_ALL"];

// S4 - when the first monthly credit is given to a new joiner.
export const FIRST_CREDIT = ["JOINING_DAY", "AFTER_FIRST_MONTH"];

// The `app_settings` keys of the leave credit policy (S1a, S2, S3, S4 and the accrual start date).
export const POLICY_KEYS = {
  accrualStartDate: "hr.leave_accrual_start_date",
  commonYearEnd: "hr.leave_common_year_end",
  categoryChangeYear: "hr.leave_category_change_year",
  categoryChangeBalance: "hr.leave_category_change_balance",
  firstCredit: "hr.leave_first_credit",
};

// Defaults used when a setting is missing. `commonYearEnd` is "MM-DD"; `accrualStartDate` is "YYYY-MM-DD".
export const POLICY_DEFAULTS = {
  accrualStartDate: "2027-01-01",
  commonYearEnd: "12-31",
  categoryChangeYear: "RESTART",
  categoryChangeBalance: "HR_DECIDES",
  firstCredit: "JOINING_DAY",
};

// Why a credit that looked due was not posted (shown to HR in the preview).
export const SKIP_REASONS = [
  "CATEGORY_NOT_ALLOWED",
  "NOT_A_CREDIT_MODE",
  "BEFORE_ACCRUAL_START",
  "BELOW_MIN_SERVICE",
  "AT_MAX_BALANCE",
  "ESI_EXCLUDED",
  "GENDER",
  "DOCTORS_ONLY",
  "INACTIVE_TYPE",
  "ALREADY_CREDITED",
  "LEDGER_OUT_OF_STEP", // the posted credits no longer match the employee's terms (planPosting plans nothing for the type)
];

// The plain-English choices of S1 "Year basis" (the wording of the design document, without the markdown emphasis).
export const YEAR_BASIS_CHOICES = [
  {
    value: YEAR_BASIS.COMMON_DATE,
    label: "Common date for everyone",
    description: "Everyone's unused leave of this type lapses on the same date each year.",
    example:
      "Example: with the common date 31 December, Ravi (joined in March) and Meena (joined in October) both lose their unused casual leave on 31 December and start the new year fresh on 1 January.",
  },
  {
    value: YEAR_BASIS.SERVICE_YEAR,
    label: "Each person's own service year",
    description:
      "The year runs from the employee's joining date, so each person's unused leave lapses on a different date.",
    example:
      "Example: Ravi joined on 1 March, so his year runs 1 March to 28 February; Meena joined on 1 October, so hers runs 1 October to 30 September. Each gets a full 12 months to use each year's leave.",
  },
];
