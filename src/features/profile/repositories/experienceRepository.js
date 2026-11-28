import "server-only";
import { createRowRepository } from "@/features/profile/repositories/listRepository";

// person_experience. total_years is derived by the service from the two dates and written through `extra`; it is never typed.
export const experienceRepository = createRowRepository({
  table: "person_experience",
  fields: [
    { key: "institution", column: "institution", type: "text" },
    { key: "isOwnHospital", column: "is_own_hospital", type: "bool" },
    { key: "designation", column: "designation", type: "text" },
    { key: "fromOn", column: "from_on", type: "date" },
    { key: "toOn", column: "to_on", type: "date" },
  ],
  readOnlyFields: [{ key: "totalYears", column: "total_years", type: "decimal" }],
  orderBy: "from_on DESC, id",
});
