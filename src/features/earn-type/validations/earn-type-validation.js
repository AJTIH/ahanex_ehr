import { z } from "zod";
import { EARN_KINDS } from "@/features/earn-type/constants/kinds";

const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(150));

export const createEarnTypeSchema = z.object({
  name,
  kind: z.enum(EARN_KINDS, { message: "Choose earning or deduction." }),
});

export const updateEarnTypeSchema = createEarnTypeSchema.extend({ isActive: z.boolean() });
