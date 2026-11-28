// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { emptyStage, stagesFromVersion, stagesToPayload } from "@/features/approval/components/workflow-manage-editors";

const named = (patch) => {
  const stage = emptyStage("S1");
  stage.steps[0] = { ...stage.steps[0], name: "Step", ...patch };
  return stage;
};

describe("the Mandatory step box (skip a stage when nobody can act)", () => {
  it("a stored skippable stage shows the box unticked, a normal one ticked", () => {
    const stages = stagesFromVersion({ stages: [
      { stageNo: 1, name: "HoD", stageType: "APPROVAL", completionRule: "ANY", requiredCount: null, dueDays: null, skipIfNoApprover: true, approvers: [] },
      { stageNo: 2, name: "HR", stageType: "APPROVAL", completionRule: "ANY", requiredCount: null, dueDays: null, skipIfNoApprover: false, approvers: [] },
    ] });
    expect(stages.map((s) => s.steps[0].mandatory)).toEqual([false, true]);
  });

  it("sends skipIfNoApprover for an unticked stage that is not the last", () => {
    const { stages } = stagesToPayload([named({ mandatory: false }), named({ mandatory: true })]);
    expect(stages.map((s) => s.skipIfNoApprover)).toEqual([true, false]);
  });

  it("never sends it for the last stage, even when the box is unticked", () => {
    const { stages } = stagesToPayload([named({ mandatory: true }), named({ mandatory: false })]);
    expect(stages.map((s) => s.skipIfNoApprover)).toEqual([false, false]);
  });
});
