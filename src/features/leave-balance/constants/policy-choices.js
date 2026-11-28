// The plain-English text of the Leave credit policy page (Settings -> HRM -> Leave credit policy). No I/O.
// The wording is the design document's section "Leave credit policy settings", without the markdown emphasis: every choice has a label, a
// description and an example (the example line starts with "Example:"). The values are the strings stored in app_settings.

// S1a - the common date on which leave of the "common date" types lapses.
export const COMMON_DATE_SETTING = {
  heading: "When does unused leave lapse?",
  intro: "Unused leave of the types that use the common date lapses on this day and month every year, for everyone.",
  description: "The date on which leave of the 'common date' types lapses.",
  example: "Example: set 31 March if the hospital runs its leave year April to March.",
  monthHint: "Choosing 28 February means the last day of February, whether or not it is a leap year.",
};

// S1 is a field of each leave type; the page only points to it.
export const YEAR_BASIS_NOTE = {
  text: "Whether a leave type uses this common date or each person's own service year is set on the leave type itself, in its \"Year basis\" field. Annual leave uses each person's own service year by default.",
  linkLabel: "Open leave types",
  linkUrl: "/settings/hrm/leave-types",
};

// The first date from which leave is credited at all (hr.leave_accrual_start_date).
export const ACCRUAL_START_SETTING = {
  heading: "When do leave credits begin?",
  label: "Accrual start date",
  intro: "The date from which monthly leave is credited.",
  description: "Leave is credited only from this date onward. A month before it is never credited.",
  example: "Example: with 1 January 2027, the first credits are for January 2027; balances from before that date are entered as opening balances.",
};

// S2 - what happens to the leave year when an employee's category changes.
export const CATEGORY_CHANGE_YEAR_CHOICES = [
  {
    value: "RESTART",
    label: "Start a new leave year from the new term",
    description:
      "The old year closes the day before the new term starts and a new one begins on the new term's first day, under the new category's rules.",
    example:
      "Example: Anu is a NATS trainee with 3 days of casual leave. On 1 September she becomes Permanent. Her trainee year closes on 31 August; from 1 September she is credited at the Permanent rate, starting from month 1.",
  },
  {
    value: "CONTINUE",
    label: "Keep the same leave year running",
    description: "The year and the month count carry on; only the rate changes from the new term's first day.",
    example: "Example: Anu keeps her month count from March; from 1 September she is simply credited at the Permanent rate.",
  },
];

export const CATEGORY_CHANGE_YEAR_SETTING = {
  heading: "When an employee's category changes, what happens to the leave year?",
  intro: "This applies when someone moves to a new category, for example from NATS trainee to Permanent.",
  choices: CATEGORY_CHANGE_YEAR_CHOICES,
};

// S3 - what happens to the old balance at that change.
export const CATEGORY_CHANGE_BALANCE_CHOICES = [
  {
    value: "HR_DECIDES",
    label: "HR decides case by case",
    description:
      "The old balance is held on the employee's record as 'awaiting HR'. HR carries forward as many days as they choose (with a reason) or lets the rest lapse.",
    example: "Example: Anu has 3 casual leave days left. HR carries 2 forward into her new year and lapses 1.",
  },
  {
    value: "CARRY_ALL",
    label: "Carry forward everything automatically",
    description: "All old balance moves into the new year, up to the maximum balance of the new category.",
    example: "Example: Anu's 3 days move over by themselves.",
  },
  {
    value: "LAPSE_ALL",
    label: "Lapse everything automatically",
    description: "The old balance is cleared when the category changes.",
    example: "Example: Anu starts her Permanent year with 0 days carried over.",
  },
];

export const CATEGORY_CHANGE_BALANCE_SETTING = {
  heading: "At that change, what happens to the old leave balance?",
  intro: "Only for leave types that lapse. Types that never lapse (for example Annual leave) simply keep their balance; no decision is needed.",
  choices: CATEGORY_CHANGE_BALANCE_CHOICES,
};

// S4 - when the first monthly credit is given to a new joiner. (The design gives only the examples here; the one-line descriptions are
// the builder's plain-English restatement of them.)
export const FIRST_CREDIT_CHOICES = [
  {
    value: "JOINING_DAY",
    label: "On the joining day",
    description: "The first monthly credit is given on the day the employee joins; the next one a month later.",
    example: "Example: Ravi joins on 20 March and receives his first month's credit on 20 March; the next on 20 April.",
  },
  {
    value: "AFTER_FIRST_MONTH",
    label: "After the first full month",
    description: "The first monthly credit is given only once the employee has completed a full month.",
    example: "Example: Ravi joins on 20 March; his first credit arrives on 20 April.",
  },
];

export const FIRST_CREDIT_SETTING = {
  heading: "When is the first monthly credit given to a new joiner?",
  intro: "Later credits follow every month from the same day.",
  choices: FIRST_CREDIT_CHOICES,
};
