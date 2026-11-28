import { z } from "zod";

// Department approvers (OQ14): a dated HEAD / INCHARGE - a named person, or the HEAD of another department.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// A real calendar date: 2026-02-31 is refused (it would roll over to March), by round-tripping through toISOString().
const realDate = (v) => {
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const date = (message) => z.string({ message }).trim().regex(ISO_DATE, message).refine(realDate, message);
const optionalId = z.preprocess((v) => (v === "" || v === undefined || v === null ? null : v), z.coerce.number().int().positive().nullable());

export const APPROVER_KINDS = ["HEAD", "INCHARGE"];
export const APPROVER_TARGETS = ["PERSON", "DEPARTMENT"];

export const departmentApproverSchema = z
  .object({
    kind: z.enum(APPROVER_KINDS, { message: "Choose head or incharge." }),
    target: z.enum(APPROVER_TARGETS, { message: "Choose a person or another department's head." }),
    userId: optionalId,
    sourceDepartmentId: optionalId,
    effectiveFrom: date("Choose the date it starts."),
    effectiveTo: z.preprocess((v) => (v === "" || v === undefined ? null : v), date("Choose a valid end date.").nullable()),
    note: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().max(200, "At most 200 characters.").nullable()),
  })
  .superRefine((data, ctx) => {
    if (data.target === "PERSON" && data.userId == null) ctx.addIssue({ code: "custom", path: ["userId"], message: "Choose the person." });
    if (data.target === "DEPARTMENT" && data.sourceDepartmentId == null) ctx.addIssue({ code: "custom", path: ["sourceDepartmentId"], message: "Choose the department whose head it is." });
    if (data.effectiveTo != null && data.effectiveTo < data.effectiveFrom) ctx.addIssue({ code: "custom", path: ["effectiveTo"], message: "The end date cannot be before the start date." });
  })
  .transform((data) => ({ ...data, userId: data.target === "PERSON" ? data.userId : null, sourceDepartmentId: data.target === "DEPARTMENT" ? data.sourceDepartmentId : null }));

export const endApproverSchema = z.object({ effectiveTo: date("Choose the last day.") });
