import { z } from "zod";
import { normalizeAmount } from "../../consultation-fee/rules/fee-rules.js";
import { DEFAULT_DESCRIPTION, INSTRUMENT_BY_TYPE, INSTRUMENT_TYPES } from "../constants/ip-advance-constants.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const toPaise = (amount) => Math.round(Number(amount) * 100);
const fromPaise = (paise) => (paise / 100).toFixed(2);

// An amount from a form: blank means none (0.00); anything else must be rupees and paise.
const money = (message) =>
  z
    .preprocess((v) => (blank(v) ? "0" : String(v).trim()), z.string().refine((v) => normalizeAmount(v) !== null, message))
    .transform((v) => normalizeAmount(v));
const text = (max) =>
  z
    .string()
    .trim()
    .max(max, `Keep it within ${max} characters.`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const block = (shape) => z.preprocess((v) => v ?? {}, z.object(shape));

const instrument = block({
  type: z.preprocess((v) => (blank(v) ? null : v), z.enum(INSTRUMENT_TYPES.map((t) => t.value), { error: "Choose cheque, demand draft or bank transfer." }).nullable()),
  amount: money("Enter the cheque / DD / transfer amount in rupees."),
  reference: text(40),
  bank: text(80),
  date: z.preprocess((v) => (blank(v) ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of the cheque, DD or transfer.").nullable()),
});

// Only the last 4 digits of a card are ever taken: the full number, the expiry and the name on the card are not part of this form, and any such key is dropped.
const card = block({
  amount: money("Enter the card amount in rupees."),
  approvalNo: text(40),
  last4: z.preprocess((v) => (blank(v) ? null : v), z.string().trim().regex(/^\d{4}$/, "Enter the last 4 digits of the card.").nullable()),
  machine: text(40),
});

const paying = (amount) => toPaise(amount) > 0;

// One advance: the amount paid in each mode, who it is for is the admission it is taken on. Parsed into the entries to write (`lines`) and the total.
export const advanceSchema = z
  .object({
    cash: money("Enter the cash amount in rupees."),
    instrument,
    card,
    description: z.preprocess((v) => (blank(v) ? DEFAULT_DESCRIPTION : v), z.string().trim().max(150, "Keep it within 150 characters.")),
    requestId: z.uuid({ error: "Reload the page and try again." }),
  })
  .superRefine((d, ctx) => {
    const issue = (path, message) => ctx.addIssue({ code: "custom", path, message });
    if (!paying(d.cash) && !paying(d.instrument.amount) && !paying(d.card.amount)) issue(["cash"], "Enter the amount received in cash, by cheque / transfer or by card.");
    if (paying(d.instrument.amount)) {
      if (!d.instrument.type) issue(["instrument", "type"], "Choose cheque, demand draft or bank transfer.");
      if (!d.instrument.reference) issue(["instrument", "reference"], "Enter the cheque, DD or transaction number.");
      if (!d.instrument.bank) issue(["instrument", "bank"], "Enter the bank.");
    }
    if (paying(d.card.amount) && !d.card.approvalNo) issue(["card", "approvalNo"], "Enter the card approval or receipt number.");
  })
  .transform((d) => {
    const lines = [];
    if (paying(d.cash)) lines.push({ mode: "CASH", amount: d.cash, reference: null, bank: null, instrumentType: null, instrumentDate: null, cardLast4: null, machine: null });
    if (paying(d.instrument.amount)) {
      lines.push({ mode: INSTRUMENT_BY_TYPE[d.instrument.type].mode, amount: d.instrument.amount, reference: d.instrument.reference, bank: d.instrument.bank, instrumentType: d.instrument.type, instrumentDate: d.instrument.date, cardLast4: null, machine: null });
    }
    if (paying(d.card.amount)) lines.push({ mode: "CARD", amount: d.card.amount, reference: d.card.approvalNo, bank: null, instrumentType: null, instrumentDate: null, cardLast4: d.card.last4, machine: d.card.machine });
    return { lines, total: fromPaise(lines.reduce((t, l) => t + toPaise(l.amount), 0)), description: d.description, requestId: d.requestId };
  });

export const cancelAdvanceSchema = z.object({ reason: z.string({ error: "Give a reason." }).trim().min(3, "Give a reason.").max(250, "Keep it within 250 characters.") });
