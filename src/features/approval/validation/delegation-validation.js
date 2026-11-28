import { z } from "zod";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// A real calendar day: 2026-02-31 is refused (it would roll over to March).
const realDate = (v) => {
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const date = (message) => z.string({ message }).trim().regex(ISO_DATE, message).refine(realDate, message);
const userId = (message) => z.coerce.number({ message }).int(message).positive(message);

export const MAX_DELEGATION_DAYS = 366;
const dayNumber = (v) => Math.round(Date.parse(`${v}T00:00:00Z`) / 86400000);

export const delegationSchema = z
  .object({
    delegatorUserId: z.preprocess((v) => (v === "" || v == null ? undefined : v), userId("Choose whose approvals are handed over.").optional()),
    delegateUserId: userId("Choose who takes over."),
    fromDate: date("Choose the first day."),
    toDate: date("Choose the last day."),
    reason: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(200, "Keep the reason under 200 characters.").nullable()),
  })
  .superRefine((d, ctx) => {
    if (d.toDate < d.fromDate) ctx.addIssue({ code: "custom", path: ["toDate"], message: "The last day cannot be before the first day." });
    else if (dayNumber(d.toDate) - dayNumber(d.fromDate) + 1 > MAX_DELEGATION_DAYS) ctx.addIssue({ code: "custom", path: ["toDate"], message: `A hand-over can last at most ${MAX_DELEGATION_DAYS} days.` });
    if (d.delegatorUserId != null && d.delegatorUserId === d.delegateUserId) ctx.addIssue({ code: "custom", path: ["delegateUserId"], message: "You cannot hand approvals to the same person." });
  });
