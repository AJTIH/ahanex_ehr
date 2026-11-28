import { z } from "zod";

const permissionIds = z.array(z.coerce.number().int().positive()).max(500);

export const createRoleSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_]{2,49}$/, "3–50 characters: capital letters, numbers and underscore, starting with a letter."),
  name: z.string().trim().min(1, "Enter a role name.").max(100),
  description: z.string().trim().max(255).optional().nullable(),
  permissionIds,
});

export const updateRoleSchema = z.object({
  name: z.string().trim().min(1, "Enter a role name.").max(100),
  description: z.string().trim().max(255).optional().nullable(),
  isActive: z.boolean(),
  permissionIds,
});
