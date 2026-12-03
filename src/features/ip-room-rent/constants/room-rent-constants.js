import { BED_CATEGORIES } from "@/features/consultation/constants/consultation-constants";
import { INSURANCE_TYPES } from "@/features/ip-admission/constants/ip-admission-constants";

export { BED_CATEGORIES, INSURANCE_TYPES };

// How a patient's day is counted for room rent (functional design 5.C). The hospital picks one; an admission keeps the policy it started under.
export const POLICIES = [
  { value: "CALENDAR_DAY", label: "Calendar day", help: "Every date the patient is in a bed is one day, charged at the bed the patient is in at the end of that day. A transfer day is charged at the new bed." },
  { value: "HOURS_24", label: "24-hour", help: "A day is 24 hours from the first allocation; each new 24-hour block is charged when it starts, at the bed the patient is in then." },
  { value: "CUTOFF", label: "Fixed cut-off time", help: "A day starts at the cut-off time (for example 12:00); each cut-off the patient stays through starts a new day, charged at the bed the patient is in then." },
  { value: "PARTIAL_DAY", label: "Partial day", help: "Charged for the hours actually spent in each bed (rate x hours / 24), one line per bed per calendar day, for completed days." },
];
export const POLICY_LABELS = Object.fromEntries(POLICIES.map((p) => [p.value, p.label]));

// Whose rate applies. ALL is the rate for anyone without a rate of their own.
export const PAYERS = [{ value: "ALL", label: "All patients" }, ...INSURANCE_TYPES];

// Extra daily charges that are not the bed (functional design 5.B).
export const ADDONS = [
  { value: "EXTRA_BED", label: "Extra bed" },
  { value: "ATTENDANT_BED", label: "Attendant bed" },
  { value: "ISOLATION", label: "Isolation" },
];

const labelsOf = (list) => Object.fromEntries(list.map((x) => [x.value, x.label]));
export const LABELS = { category: labelsOf(BED_CATEGORIES), payer: labelsOf(PAYERS), addon: labelsOf(ADDONS), policy: POLICY_LABELS };

// An item of the tariff is a bed category or an add-on.
export const TARIFF_ITEMS = [...BED_CATEGORIES.map((c) => ({ ...c, kind: "ROOM" })), ...ADDONS.map((a) => ({ ...a, kind: "ADDON" }))];
export const ITEM_LABELS = { ...LABELS.category, ...LABELS.addon };

export const paths = { home: "/ip/room-rent", tariffs: "/ip/room-rent/tariffs", policy: "/ip/room-rent/policy" };
