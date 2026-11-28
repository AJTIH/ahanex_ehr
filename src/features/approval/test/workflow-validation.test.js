import { describe, expect, it } from "vitest";
import { chooseWorkflow } from "@/features/approval/rules/workflow-match";
import { checkStages, createWorkflowSchema, saveDraftSchema, updateDetailsSchema } from "@/features/approval/validation/workflow-validation";

const base = { code: "prob-org", name: "  Probation   approval ", documentType: "PROBATION_CONFIRMATION", scope: "ORGANIZATION", organizationId: 2, departmentIds: [] };
const stage = (patch = {}) => ({ name: "HoD", stageType: "APPROVAL", completionRule: "ANY", requiredCount: null, dueDays: null, approvers: [{ source: "DEPT_HEAD" }], ...patch });

describe("chooseWorkflow", () => {
  it("prefers the department workflow, then the organization one, then nothing", () => {
    expect(chooseWorkflow({ department: { id: 1 }, organization: { id: 2 } })).toEqual({ id: 1 });
    expect(chooseWorkflow({ department: null, organization: { id: 2 } })).toEqual({ id: 2 });
    expect(chooseWorkflow({})).toBeNull();
  });
});

describe("createWorkflowSchema", () => {
  it("upper-cases the code and tidies the name", () => {
    const parsed = createWorkflowSchema.parse(base);
    expect(parsed.code).toBe("PROB-ORG");
    expect(parsed.name).toBe("Probation approval");
  });

  it("needs departments for a department workflow and none for an organization workflow", () => {
    expect(createWorkflowSchema.safeParse({ ...base, scope: "DEPARTMENT" }).success).toBe(false);
    expect(createWorkflowSchema.safeParse({ ...base, scope: "DEPARTMENT", departmentIds: [3, 3, 4] }).data.departmentIds).toEqual([3, 4]);
    expect(createWorkflowSchema.safeParse({ ...base, departmentIds: [3] }).success).toBe(false);
  });

  it("rejects a bad code, an unknown document and a missing organization", () => {
    expect(createWorkflowSchema.safeParse({ ...base, code: "has space" }).success).toBe(false);
    expect(createWorkflowSchema.safeParse({ ...base, documentType: "PURCHASE_ORDER" }).success).toBe(false);
    expect(createWorkflowSchema.safeParse({ ...base, organizationId: undefined }).success).toBe(false);
  });
});

describe("updateDetailsSchema / saveDraftSchema", () => {
  it("accepts a name, an empty note and a department list", () => {
    expect(updateDetailsSchema.parse({ name: "X", description: "", departmentIds: [1] })).toEqual({ name: "X", description: null, departmentIds: [1] });
  });

  it("lets a draft hold a stage with no approver yet, but checkStages stops publishing it", () => {
    const parsed = saveDraftSchema.parse({ note: null, stages: [stage({ approvers: [] })] });
    expect(checkStages(parsed.stages)).toEqual([{ stageNo: 1, message: "Stage 1 has no approver." }]);
    expect(checkStages([])).toEqual([{ stageNo: null, message: "Add at least one stage." }]);
    expect(checkStages(saveDraftSchema.parse({ note: null, stages: [stage()] }).stages)).toEqual([]);
  });

  it("keeps the approver rules: a named department needs its department", () => {
    expect(saveDraftSchema.safeParse({ note: null, stages: [stage({ approvers: [{ source: "NAMED_DEPT" }] })] }).success).toBe(false);
    expect(saveDraftSchema.safeParse({ note: null, stages: [stage({ completionRule: "COUNT" })] }).success).toBe(false);
  });
});

describe("skipping a stage when nobody can act", () => {
  it("defaults to false and accepts true", () => {
    expect(saveDraftSchema.parse({ note: null, stages: [stage()] }).stages[0].skipIfNoApprover).toBe(false);
    expect(saveDraftSchema.parse({ note: null, stages: [stage({ skipIfNoApprover: true }), stage()] }).stages[0].skipIfNoApprover).toBe(true);
  });

  it("stops publishing when the LAST stage can be skipped", () => {
    const stages = saveDraftSchema.parse({ note: null, stages: [stage(), stage({ skipIfNoApprover: true })] }).stages;
    expect(checkStages(stages)).toEqual([{ stageNo: 2, message: 'Stage 2 is the last stage, so it cannot be skipped. Tick "Mandatory step" on it.' }]);
  });

  it("allows a skippable stage that is not the last", () => {
    const stages = saveDraftSchema.parse({ note: null, stages: [stage({ skipIfNoApprover: true }), stage()] }).stages;
    expect(checkStages(stages)).toEqual([]);
  });
});

