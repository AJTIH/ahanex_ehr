import "server-only";
import { createListService } from "@/features/profile/services/listSectionService";
import { experienceRepository } from "@/features/profile/repositories/experienceRepository";
import { totalYears } from "@/features/profile/lib/list-rules";
import { experienceSchema, experienceUpdateSchema } from "@/features/profile/validations/list-validation";

// Earlier work. total_years is computed here from the two dates (never taken from the client); there is no previous-salary field (owner decision).
export const experienceService = createListService({
  repository: experienceRepository,
  entityType: "person_experience",
  noun: "experience",
  addSchema: experienceSchema,
  updateSchema: experienceUpdateSchema,
  fieldKeys: ["institution", "isOwnHospital", "designation", "fromOn", "toOn"],
  async prepare({ data }) {
    return { extra: { total_years: totalYears(data.fromOn, data.toOn) } };
  },
});
