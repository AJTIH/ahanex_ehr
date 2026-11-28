import { z } from "zod";
import { entitlementRowSchema } from "@/features/leave-type/validations/leave-type-validation";

// The category is stated once for the whole save, so a row carries no category of its own (the action puts it in).
const changeRow = entitlementRowSchema.omit({ employmentCategoryId: true });

// What the "Leave by category" screen sends: only the leave types the user changed, each with the stale-save token it loaded.
export const saveCategoryMatrixSchema = z.object({
  employmentCategoryId: z.number().int().positive(),
  changes: z
    .array(
      z.object({
        leaveTypeId: z.number().int().positive(),
        expectedUpdatedAt: z.string().min(1, "Reload the page and try again."),
        row: changeRow,
      }),
    )
    .min(1, "Nothing to save.")
    .max(200)
    .refine((changes) => new Set(changes.map((change) => change.leaveTypeId)).size === changes.length, "Each leave type can appear only once."),
});
