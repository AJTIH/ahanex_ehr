import { z } from "zod";

// A calendar day as the browser's date field sends it. It must be a real date.
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value, "Enter a real date.");

export const reviewSchema = z.object({ kind: z.enum(["MID", "FINAL"], { message: "Choose which review." }), doneOn: day });

// Why probation is extended: a fixed list (the code goes in the audit trail), plus an optional note that stays with the probation
// record. Free text never goes into the audit trail (CLAUDE.md rule 6).
export const EXTENSION_REASONS = ["TRAINING_PENDING", "REVIEW_PENDING", "ABSENCE", "VERIFICATION_PENDING", "OTHER"];
export const EXTENSION_REASON_LABELS = {
  TRAINING_PENDING: "Training or induction not yet complete",
  REVIEW_PENDING: "A review is still pending",
  ABSENCE: "Long absence during probation",
  VERIFICATION_PENDING: "Verification or documents pending",
  OTHER: "Other",
};

export const extendSchema = z.object({
  days: z.number({ message: "Enter the number of days." }).int("Enter whole days.").min(1, "Enter at least 1 day.").max(120, "Enter at most 120 days."),
  reasonCode: z.enum(EXTENSION_REASONS, { message: "Choose the reason for the extension." }),
  note: z.preprocess((value) => (value === "" || value === undefined ? null : value), z.string().trim().max(200, "Keep the note under 200 characters.").nullable()),
});

export const confirmSchema = z.object({ confirmedOn: day });
