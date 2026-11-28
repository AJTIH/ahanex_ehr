import { z } from "zod";

const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(100, "Keep the name under 100 characters."));
// A higher rank is more senior. 1000 is far above any real scale; the column holds up to 65 535.
const levelRank = z
  .number({ message: "Enter the rank." })
  .int("Enter a whole number.")
  .min(1, "Enter a rank of at least 1.")
  .max(1000, "Enter a rank of at most 1000.");

export const createSeniorityLevelSchema = z.object({ name, levelRank });
export const updateSeniorityLevelSchema = z.object({ name, levelRank, isActive: z.boolean() });
