// Process credits: the plain-English sentence for each reason code the preview returns for a leave type that is not credited. The
// service already reports the hidden reasons (statutory and personal ones) as the neutral NOT_ELIGIBLE, so this screen never names them.
// An unknown code falls back to FALLBACK_REASON. `startDate` is the credit policy's crediting start date, already formatted for display.

export const FALLBACK_REASON = "Not credited";

const REASONS = {
  CATEGORY_NOT_ALLOWED: () => "This category does not get this leave",
  NOT_A_CREDIT_MODE: () => "Allowed, no monthly credit",
  BEFORE_ACCRUAL_START: (startDate) => (startDate ? `Crediting starts on ${startDate}` : "Before the crediting start date"),
  BELOW_MIN_SERVICE: () => "Not enough service yet",
  AT_MAX_BALANCE: () => "At the maximum balance",
  DOCTORS_ONLY: () => "Not credited yet (doctors only)",
  INACTIVE_TYPE: () => "This leave type is inactive",
  NOT_ELIGIBLE: () => "Not eligible for this leave type",
  LEDGER_OUT_OF_STEP: () => "The leave already posted does not match this employee's terms. Ask an administrator to review it.",
};

export const reasonText = (code, startDate = "") => (Object.hasOwn(REASONS, code) ? REASONS[code](startDate) : FALLBACK_REASON);

// One planned ledger row, as a line of the preview: "CL +1.0 on 20 Jan 2027", "CL lapses -12.0 on ...", "CL carried forward +3.0 on ...".
const KIND_TEXT = { CREDIT: "", LAPSE: " lapses", CARRY_FORWARD: " carried forward" };
const signed = (days) => (String(days).startsWith("-") ? String(days) : `+${days}`);

export function entryText(row, dateText) {
  const kind = Object.hasOwn(KIND_TEXT, row.entryKind) ? KIND_TEXT[row.entryKind] : "";
  return `${row.code ?? "Leave"}${kind} ${signed(row.days)} on ${dateText}`;
}

// The preview table keeps one employee on a short row: the planned rows of one leave type and kind become one line, and the leave types that
// share a reason for not being credited become one line. Days are DECIMAL strings with one or two places, so they are added as whole
// hundredths and written back as text (never as a float such as 0.30000000000000004).
const hundredths = (days) => Math.round(Number(days) * 100);
function daysText(total) {
  const text = (total / 100).toFixed(2);
  return text.endsWith("0") ? text.slice(0, -1) : text;
}

// rows: an employee's planned ledger rows. Returns [{ key, text }]: a single row reads as entryText ("CL +1.0 on 20 Jan 2027"); several of the
// same leave type and kind read "CL +3.0 · 3 entries, 20 Jan – 20 Mar 2027" (the total days, how many rows, first and last day).
// `formatDate` writes a day for display.
export function groupEntries(rows, formatDate) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.leaveTypeId}|${row.entryKind}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].map(([key, members]) => {
    const first = members[0];
    const kind = Object.hasOwn(KIND_TEXT, first.entryKind) ? KIND_TEXT[first.entryKind] : "";
    const label = `${first.code ?? "Leave"}${kind}`;
    const quantity = members.length === 1 ? signed(first.days) : signed(daysText(members.reduce((sum, m) => sum + hundredths(m.days), 0)));
    const days = members.map((m) => m.effectiveOn).sort();
    const range = days[0] === days[days.length - 1] ? formatDate(days[0]) : `${formatDate(days[0])} – ${formatDate(days[days.length - 1])}`;
    const detail = members.length === 1 ? `on ${range}` : `· ${members.length} entries, ${range}`;
    // `text` is the whole line; the parts let the screen show the quantity in its own colour (`tone`: credit, lapse or carry).
    return { key, label, quantity, detail, tone: ENTRY_TONE[first.entryKind] ?? "credit", text: `${label} ${quantity} ${detail}` };
  });
}

const ENTRY_TONE = { CREDIT: "credit", LAPSE: "lapse", CARRY_FORWARD: "carry" };

// skipped: an employee's not-credited leave types ({ code, reason }). Returns [{ key, text }], one per reason: "CL, SL: Not enough service yet".
export function groupSkips(skipped, startDate = "") {
  const groups = new Map();
  for (const skip of skipped) {
    if (!groups.has(skip.reason)) groups.set(skip.reason, []);
    if (skip.code) groups.get(skip.reason).push(skip.code);
  }
  return [...groups].map(([reason, codes]) => ({ key: reason, text: `${codes.length ? `${codes.join(", ")}: ` : ""}${reasonText(reason, startDate)}` }));
}
