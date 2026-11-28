import { z } from "zod";

const departmentId = z.coerce.number({ message: "Choose a department." }).int().positive("Choose a department.");
const organizationId = z.coerce.number({ message: "Choose an organization." }).int().positive("Choose an organization.");
const month = z.string({ message: "Choose a month." }).regex(/^\d{4}-\d{2}$/, "Choose a month.");

const reason = z.string({ message: "Give a reason (3 to 200 characters)." }).trim().min(3, "Give a reason (3 to 200 characters).").max(200, "Give a reason (3 to 200 characters).");
const lineId = z.coerce.number({ message: "Choose an employee line." }).int().positive("Choose an employee line.");

// A run is one department and one month (design-hr-payroll-by-department 4.1). The same pair is the pre-check screen's input.
export const startPeriodSchema = z.object({ departmentId, month });
export const cancelPeriodSchema = z.object({ departmentId, month, reason });

// "Start all": every department of the organization that the actor may run, or the chosen department (with the departments below it when includeChildren).
export const startManySchema = z.object({
  organizationId,
  departmentId: departmentId.nullish(),
  includeChildren: z.boolean().optional().default(false),
  month,
});

// The review table. pageSize above 100 is accepted here and clamped to 100 by the service.
export const listLinesSchema = z.object({
  departmentId,
  month,
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().optional().default(50),
});
// The department list of an organization for a month (design-hr-payroll-by-department 4.8). q searches the department name; status is one of the
// list's statuses (empty = all). pageSize above 50 is accepted here and clamped to 50 by the service.
export const DEPARTMENT_LIST_STATUSES = ["OPEN", "BLOCKED", "RUNNING", "READY", "FINALISED"];
export const listDepartmentsSchema = z.object({
  organizationId,
  month,
  q: z.string().trim().max(100, "Search with at most 100 characters.").optional().default(""),
  status: z.union([z.enum(DEPARTMENT_LIST_STATUSES), z.literal("")]).nullish(),
  page: z.coerce.number().int().positive().optional().default(1),
  pageSize: z.coerce.number().int().positive().optional().default(25),
});
export const excludeLineSchema = z.object({ lineId, reason });
export const includeLineSchema = z.object({ lineId });
