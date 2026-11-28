// Fixed lists shared by the leave-type validation, form and entitlement dialog. Not masters: the enum columns of migration 0052.
export const GENDER_RESTRICTIONS = ["ANY", "FEMALE", "MALE"];
export const GENDER_RESTRICTION_LABELS = { ANY: "Anyone", FEMALE: "Women only", MALE: "Men only" };

export const CREDIT_MODES = ["MONTHLY", "ON_COMPLETION", "YEARLY", "PER_OCCASION", "NONE"];
export const CREDIT_MODE_LABELS = {
  MONTHLY: "Monthly (a share of the yearly days each month)",
  ON_COMPLETION: "On completion (all days after the service period)",
  YEARLY: "Yearly (all days at the start of the year)",
  PER_OCCASION: "Per occasion (maximum days for one occasion, e.g. maternity)",
  NONE: "None (no quota)",
};
