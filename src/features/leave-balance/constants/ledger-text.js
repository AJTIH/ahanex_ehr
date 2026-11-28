// Plain-words text for the leave balance screens (Balances, one employee's leave page, Awaiting HR). No I/O, client-safe.
// Days are decimal text with one decimal as the ledger service returns them; nothing here turns them into floats.

const KIND_TEXT = {
  CREDIT: "Credit",
  OPENING: "Opening balance",
  ADJUSTMENT: "Adjustment",
  LAPSE: "Lapse",
  DEBIT: "Leave taken",
  REVERSAL: "Leave reversed",
};

// "Credit", "Opening balance", ... A carry forward is two rows (out of the old year, into the new one), so its sign says which.
export function kindText(kind, days = "") {
  if (kind === "CARRY_FORWARD") {
    if (String(days).startsWith("-")) return "Carried forward - out of the old year";
    return "Carried forward - into the new year";
  }
  return Object.hasOwn(KIND_TEXT, kind) ? KIND_TEXT[kind] : "Entry";
}

// "+1.0" / "-2.0": the sign is always shown.
export const signedDays = (days) => (String(days).startsWith("-") ? String(days) : `+${days}`);

// "12.00" -> "12", "12.50" -> "12.5": for display only (string work, never a float).
const trimmed = (value) => String(value).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

// How a leave type is credited, in words, from the category's rule.
export function creditModeText(creditMode, daysPerYear) {
  const days = trimmed(daysPerYear ?? 0);
  switch (creditMode) {
    case "MONTHLY":
      return `${days} days a year, credited month by month`;
    case "ON_COMPLETION":
      return `${days} days, credited after the service period`;
    case "YEARLY":
      return `${days} days a year, credited at the start of the year`;
    case "PER_OCCASION":
      return `Up to ${days} days for each occasion`;
    case "NONE":
      return "Allowed, no quota";
    default:
      return "Allowed";
  }
}

// Integer tenths -> "2.0". Only for non-negative tenths (the live carry / lapse sentence); exact integer arithmetic.
export const tenthsText = (tenths) => `${Math.trunc(tenths / 10)}.${tenths % 10}`;
