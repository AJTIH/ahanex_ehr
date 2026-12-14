import { z } from "zod";
import { STORE_MODULE_CODES } from "../../inventory/constants/inventory-constants.js";

const id = (message) => z.coerce.number({ error: message }).int(message).positive(message);

export const setStoreMapSchema = z.object({
  moduleCode: z.enum(STORE_MODULE_CODES, { error: "Choose a module." }),
  departmentIds: z.array(id("Choose valid stores.")).min(1, "Choose at least one store."),
  defaultDepartmentId: id("Choose the default store."),
});
