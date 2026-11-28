import "server-only";
import { createRowRepository } from "@/features/profile/repositories/listRepository";

// person_relatives. mrd_verified is read but never written here: nothing sets it in this slice.
export const relativeRepository = createRowRepository({
  table: "person_relatives",
  fields: [
    { key: "relation", column: "relation", type: "text" },
    { key: "name", column: "name", type: "text" },
    { key: "sex", column: "sex", type: "enum" },
    { key: "dateOfBirth", column: "date_of_birth", type: "date" },
    { key: "approxAge", column: "approx_age", type: "int" },
    { key: "mobile", column: "mobile", type: "text" },
    { key: "address", column: "address", type: "text" },
    { key: "mrdNumber", column: "mrd_number", type: "text" },
  ],
  readOnlyFields: [{ key: "mrdVerified", column: "mrd_verified", type: "bool" }],
});
