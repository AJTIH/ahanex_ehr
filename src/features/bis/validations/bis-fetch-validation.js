import { z } from "zod";

// Shape/type only — "is the dataset enabled", "is a fetch already queued" are business rules in bisFetchService.

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-10-14.");
const MAX_RANGE_DAYS = 400;

export const requestFetchSchema = z
  .object({
    datasetCode: z.string().trim().min(1, "Choose a dataset."), // a dataset code, or "ALL"
    mode: z.enum(["since_last_success", "range"]),
    fromDate: z.union([dateString, z.literal("")]).optional(),
    toDate: z.union([dateString, z.literal("")]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode !== "range") return;
    if (!data.fromDate || !data.toDate) {
      ctx.addIssue({ code: "custom", path: ["fromDate"], message: "Choose a from and to date." });
      return;
    }
    if (data.fromDate > data.toDate) {
      ctx.addIssue({ code: "custom", path: ["toDate"], message: "The to date must not be before the from date." });
      return;
    }
    const days = (Date.parse(data.toDate) - Date.parse(data.fromDate)) / 86400000 + 1;
    if (days > MAX_RANGE_DAYS) {
      ctx.addIssue({ code: "custom", path: ["toDate"], message: `Fetch at most ${MAX_RANGE_DAYS} days at a time.` });
    }
  });

export const fetchSettingsSchema = z.object({
  nightlyEnabled: z.boolean(),
  nightlyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 01:30."),
  recheckDays: z.coerce.number().int("Use a whole number.").min(0, "Use 0 to 14.").max(14, "Use 0 to 14."),
});
