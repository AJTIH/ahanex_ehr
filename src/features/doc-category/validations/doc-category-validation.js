import { z } from "zod";

const name = z.string().trim().min(1, "Enter a name.").max(150);

// parentId is null for a master category. The level and the category number are worked out by the server.
export const createDocCategorySchema = z.object({
  parentId: z.number().int().positive().nullable(),
  name,
});

// A category never moves to another parent; only its name and active flag change.
export const updateDocCategorySchema = z.object({ name, isActive: z.boolean() });

export const moveDocCategorySchema = z.object({ direction: z.enum(["up", "down"]) });

// The form in the dialog: the same name rule, plus the active flag when editing.
export const docCategoryFormSchema = z.object({ name, isActive: z.boolean() });
