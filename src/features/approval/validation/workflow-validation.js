import { z } from "zod";
import { APPROVER_SOURCE_CODES } from "@/features/approval/constants/approver-sources";
import { COMPLETION_RULE_CODES } from "@/features/approval/constants/completion-rules";
import { DOCUMENT_KIND_CODES } from "@/features/approval/constants/document-kinds";
import { STAGE_TYPE_CODES } from "@/features/approval/constants/stage-types";

const text = (label, max) =>
  z.string().trim().transform((value) => value.replace(/\s+/g, " ")).pipe(z.string().min(1, `Enter ${label}.`).max(max, `Keep ${label} under ${max} characters.`));
const optionalId = z.number().int().positive().nullable().default(null);
const optionalText = (max) => z.string().trim().max(max, `Keep it under ${max} characters.`).transform((v) => (v === "" ? null : v)).nullable().default(null);

export const MAX_STAGES = 12;
export const MAX_APPROVERS_PER_STAGE = 10;
export const MAX_DEPARTMENTS = 200;
export const WORKFLOW_SCOPES = ["ORGANIZATION", "DEPARTMENT"];

export const approverSchema = z
  .object({ source: z.enum(APPROVER_SOURCE_CODES, { message: "Choose who approves." }), departmentId: optionalId, roleId: optionalId, userId: optionalId })
  .superRefine((a, ctx) => {
    const need = { NAMED_DEPT: ["departmentId", "Choose the department."], ROLE: ["roleId", "Choose the role."], PERSON: ["userId", "Choose the person."] }[a.source];
    for (const field of ["departmentId", "roleId", "userId"]) {
      if (need && need[0] === field) {
        if (a[field] == null) ctx.addIssue({ code: "custom", path: [field], message: need[1] });
      } else if (a[field] != null) {
        ctx.addIssue({ code: "custom", path: [field], message: "This choice does not apply to the selected source." });
      }
    }
  });

// A stage as saved in a draft. An unfinished draft may hold a stage with no approver yet; "check" and "publish" insist on one (see checkStages).
export const stageSchema = z
  .object({
    name: text("a stage name", 120),
    stageType: z.enum(STAGE_TYPE_CODES, { message: "Choose the stage type." }),
    completionRule: z.enum(COMPLETION_RULE_CODES, { message: "Choose who completes the stage." }),
    requiredCount: z.number().int().positive().nullable().default(null),
    dueDays: z.number().int().min(1, "Enter at least 1 day.").max(365, "Enter at most 365 days.").nullable().default(null),
    skipIfNoApprover: z.boolean().default(false), // skip the stage when nobody can act on it (for example the applicant is the head); never the last stage
    approvers: z.array(approverSchema).max(MAX_APPROVERS_PER_STAGE, `Add at most ${MAX_APPROVERS_PER_STAGE} approver sources.`),
  })
  .superRefine((s, ctx) => {
    if (s.completionRule === "COUNT" && (s.requiredCount == null || s.requiredCount < 1)) {
      ctx.addIssue({ code: "custom", path: ["requiredCount"], message: "Enter how many approvers are needed." });
    }
    if (s.completionRule !== "COUNT" && s.requiredCount != null) {
      ctx.addIssue({ code: "custom", path: ["requiredCount"], message: "A number is only used for 'a set number of them'." });
    }
  });

const departmentIds = z.array(z.number().int().positive()).max(MAX_DEPARTMENTS, `Choose at most ${MAX_DEPARTMENTS} departments.`).transform((ids) => [...new Set(ids)]);

const scopeShape = (w, ctx) => {
  if (w.scope === "DEPARTMENT" && w.departmentIds.length === 0) ctx.addIssue({ code: "custom", path: ["departmentIds"], message: "Choose at least one department." });
  if (w.scope === "ORGANIZATION" && w.departmentIds.length > 0) ctx.addIssue({ code: "custom", path: ["departmentIds"], message: "A whole-organization workflow does not list departments." });
};

export const createWorkflowSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/, "Capital letters, digits, - and _, up to 40."),
    name: text("a workflow name", 150),
    documentType: z.enum(DOCUMENT_KIND_CODES, { message: "Choose the document." }),
    scope: z.enum(WORKFLOW_SCOPES, { message: "Choose who it applies to." }),
    organizationId: z.number({ message: "Choose the organization." }).int().positive("Choose the organization."),
    departmentIds: departmentIds.default([]),
    description: optionalText(500),
  })
  .superRefine(scopeShape);

// The code, document, organization and scope never change after creation; the name, note and (for a department workflow) the departments may.
export const updateDetailsSchema = z.object({ name: text("a workflow name", 150), description: optionalText(500), departmentIds: departmentIds.default([]) });

export const saveDraftSchema = z.object({
  note: optionalText(255),
  stages: z.array(stageSchema).max(MAX_STAGES, `Add at most ${MAX_STAGES} stages.`),
});

// What stops a version from being published: [{ stageNo|null, message }]. Empty = fine.
export function checkStages(stages) {
  const issues = [];
  if (stages.length === 0) issues.push({ stageNo: null, message: "Add at least one stage." });
  stages.forEach((stage, index) => {
    if (stage.approvers.length === 0) issues.push({ stageNo: index + 1, message: `Stage ${index + 1} has no approver.` });
    if (stage.skipIfNoApprover && index === stages.length - 1) issues.push({ stageNo: index + 1, message: `Stage ${index + 1} is the last stage, so it cannot be skipped. Tick "Mandatory step" on it.` });
  });
  return issues;
}
