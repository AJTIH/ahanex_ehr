import { z } from "zod";
import { gstinSchema, refineStateMatchesGstin, stateCodeSchema } from "../../inventory/validations/inventory-validation.js";

const name = (what) => z.string().trim().min(1, `Enter the ${what} name.`).max(150);

// Only the name and the active flag change. The code is fixed, and organizations are never added or deleted.
export const updateOrganizationSchema = z.object({
  name: name("organization"),
  isActive: z.boolean(),
});

const isTimeZone = (value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

// The campus is never deactivated (everyone signs in to it), so there is no active flag here. GSTIN and state code are the clinic's own
// GST registration (optional; when both are given the state code is the GSTIN's first two digits).
export const updateCampusSchema = z
  .object({
    name: name("campus"),
    timezone: z.string().trim().min(1, "Choose a time zone.").max(40).refine(isTimeZone, "Choose a valid time zone."),
    gstin: gstinSchema,
    stateCode: stateCodeSchema,
  })
  .superRefine(refineStateMatchesGstin);
