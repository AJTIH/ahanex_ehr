import { z } from "zod";

export const DOC_UNLOCK_RANGE = { min: 1, max: 120, fallback: 15 };

// Shape checks only; the service authorizes and audits.
export const docUnlockSchema = z.object({
  minutes: z.coerce
    .number({ message: "Enter a number of minutes." })
    .int("Use whole minutes.")
    .min(DOC_UNLOCK_RANGE.min, `At least ${DOC_UNLOCK_RANGE.min} minute.`)
    .max(DOC_UNLOCK_RANGE.max, `At most ${DOC_UNLOCK_RANGE.max} minutes.`),
});
