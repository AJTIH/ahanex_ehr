import { z } from "zod";
import { HOLIDAY_TYPES, MAX_HOLIDAY_DATE, MAX_HOLIDAY_ORGANIZATIONS, MIN_HOLIDAY_DATE } from "@/features/holiday/constants/holiday-constants";

// A real calendar day 'YYYY-MM-DD' (2026-02-30 is refused) between 2000-01-01 and 2100-12-31. One check, in order: shape, range, real day.
const holidayDate = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const fail = (message) => ctx.addIssue({ code: "custom", message });
    if (value === "") return fail("Enter the date.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return fail("Enter a valid date.");
    if (value < MIN_HOLIDAY_DATE || value > MAX_HOLIDAY_DATE) return fail("The date must be between 2000 and 2100.");
    const [year, month, day] = value.split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return fail("That date does not exist.");
  });
const name = z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, "Enter a name.").max(150, "Keep the name under 150 characters."));

const fields = {
  holidayDate,
  name,
  holidayType: z.enum(HOLIDAY_TYPES, { message: "Choose the type of holiday." }),
};

export const holidaySchema = z.object(fields);
// The Active switch belongs to the edit form.
export const updateHolidaySchema = z.object({ ...fields, isActive: z.boolean() });

// The institutions of one holiday. An empty list means every institution.
export const saveHolidayOrganizationsSchema = z.object({
  organizationIds: z
    .array(z.number().int().positive())
    .max(MAX_HOLIDAY_ORGANIZATIONS, `A holiday can be limited to at most ${MAX_HOLIDAY_ORGANIZATIONS} institutions.`)
    .refine((ids) => new Set(ids).size === ids.length, "Each institution can appear only once."),
  expectedUpdatedAt: z.string().min(1, "Reload the page and try again."),
});
