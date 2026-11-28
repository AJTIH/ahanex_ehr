import { z } from "zod";
import { NATURES, TREATMENT_FLAGS } from "@/features/pay-head/constants/treatments";

const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(150));
const flags = Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, z.boolean().default(false)]));

// Shape only. The service decides which flags may be on (none for a deduction head) and checks the earn type.
export const createPayHeadSchema = z.object({
  name,
  earnTypeId: z.coerce.number({ message: "Choose an earn type." }).int().positive("Choose an earn type."),
  nature: z.enum(NATURES, { message: "Choose fixed or variable." }),
  ...flags,
});

export const updatePayHeadSchema = createPayHeadSchema.extend({ isActive: z.boolean() });
