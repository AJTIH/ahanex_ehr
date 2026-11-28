import "server-only";
import { createListService } from "@/features/profile/services/listSectionService";
import { relativeRepository } from "@/features/profile/repositories/relativeRepository";
import { relativeSchema, relativeUpdateSchema } from "@/features/profile/validations/list-validation";

// Relatives registered as hospital patients. The MRD number is typed by HR and is never looked up live in the hospital system.
// The audit row names the changed fields only: name, MRD number, mobile and address are personal data.
export const relativeService = createListService({
  repository: relativeRepository,
  entityType: "person_relatives",
  noun: "relative",
  addSchema: relativeSchema,
  updateSchema: relativeUpdateSchema,
  fieldKeys: ["relation", "name", "sex", "dateOfBirth", "approxAge", "mobile", "address", "mrdNumber"],
  duplicateMessage: "This MRD number is already listed for this person.",
});
