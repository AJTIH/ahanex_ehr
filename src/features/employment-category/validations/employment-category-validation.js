import { z } from "zod";
import { STAGES } from "@/features/employment-category/constants/stages";

const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(150));
const months = (max) => z.number().int("Enter whole months.").min(1, "Enter at least 1 month.").max(max, `Enter at most ${max} months.`);

const base = z.object({
  name,
  stage: z.enum(STAGES, { message: "Choose a stage." }),
  termMonths: months(60).nullable(),
  maxTotalMonths: months(120).nullable(),
  hasProbation: z.boolean(),
  isPfEsiEligible: z.boolean(),
});

// A refined object cannot be extended in zod 4, so the rules are applied to each finished object.
function withRules(schema) {
  return schema.superRefine((data, ctx) => {
    if (data.stage === "PERMANENT" && data.termMonths !== null) ctx.addIssue({ code: "custom", path: ["termMonths"], message: "A permanent category has no term length." });
    if (data.stage !== "PERMANENT" && data.termMonths === null) ctx.addIssue({ code: "custom", path: ["termMonths"], message: "Enter the length of one term in months." });
    if (data.stage === "POST_RETIREMENT" && data.maxTotalMonths === null) ctx.addIssue({ code: "custom", path: ["maxTotalMonths"], message: "Enter the total limit in months (the policy allows 36)." });
    if (data.maxTotalMonths !== null && data.stage !== "POST_RETIREMENT") ctx.addIssue({ code: "custom", path: ["maxTotalMonths"], message: "Only a post-retirement category has a total limit." });
    if (data.maxTotalMonths !== null && data.termMonths !== null && data.maxTotalMonths < data.termMonths) ctx.addIssue({ code: "custom", path: ["maxTotalMonths"], message: "The total limit cannot be less than one term." });
  });
}

export const createEmploymentCategorySchema = withRules(base);
export const updateEmploymentCategorySchema = withRules(base.extend({ isActive: z.boolean() }));
