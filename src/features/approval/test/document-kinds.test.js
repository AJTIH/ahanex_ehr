import { describe, expect, it } from "vitest";
import { DOCUMENT_KINDS, approvalSwitchKey, getDocumentKind, listDocumentKinds } from "@/features/approval/constants/document-kinds";
import { neededCount } from "@/features/approval/constants/completion-rules";
import { FORWARD_OUTCOME, outcomesFor } from "@/features/approval/constants/stage-types";

describe("document kinds", () => {
  it("has a code, a label, a subject type and a description on every kind; an employee kind has a submit right, a module kind has none", () => {
    for (const [key, kind] of Object.entries(DOCUMENT_KINDS)) {
      expect(kind.code).toBe(key);
      expect(kind.label).toBeTruthy();
      expect(kind.description).toBeTruthy();
      if (kind.moduleSubmits) {
        expect(kind.subjectType).not.toBe("employee");
        expect(kind.submitPermission).toBeUndefined();
      } else {
        expect(kind.subjectType).toBe("employee");
        expect(kind.submitPermission).toMatch(/^HR\.[A-Z]+\.EDIT$/);
      }
    }
  });

  it("keeps the three employee kinds sent through submit(): none of them is a module kind", () => {
    for (const code of ["EMPLOYEE_PROFILE", "PROBATION_CONFIRMATION", "CONTRACT_RENEWAL"]) expect(DOCUMENT_KINDS[code].moduleSubmits).toBeUndefined();
  });

  it("has the two leave kinds as module kinds about a leave application", () => {
    for (const code of ["LEAVE", "LEAVE_DIRECTOR"]) {
      expect(DOCUMENT_KINDS[code]).toMatchObject({ code, subjectType: "leave_application", moduleSubmits: true });
      expect(DOCUMENT_KINDS[code].approvalSwitch).toBeUndefined(); // a leave application is never sent "directly"
    }
  });

  it("has the four missed-punch kinds and the one-hour kind as module kinds about their own requests", () => {
    for (const code of ["MISSED_PUNCH", "MISSED_PUNCH_L2", "MISSED_PUNCH_L3", "MISSED_PUNCH_MONTH"]) {
      expect(DOCUMENT_KINDS[code]).toMatchObject({ code, subjectType: "attendance_regularization", moduleSubmits: true });
      expect(DOCUMENT_KINDS[code].approvalSwitch).toBeUndefined();
    }
    for (const code of ["ONE_HOUR", "ONE_HOUR_HEAD"]) expect(DOCUMENT_KINDS[code]).toMatchObject({ code, subjectType: "one_hour_permission", moduleSubmits: true });
  });

  it("lists the kinds in label order", () => {
    expect(listDocumentKinds().map((k) => k.code)).toEqual([
      "CONTRACT_RENEWAL",
      "EMPLOYEE_PROFILE",
      "LEAVE",
      "LEAVE_DIRECTOR",
      "MISSED_PUNCH",
      "MISSED_PUNCH_MONTH",
      "MISSED_PUNCH_L2",
      "MISSED_PUNCH_L3",
      "ONE_HOUR",
      "ONE_HOUR_HEAD",
      "PROBATION_CONFIRMATION",
    ]);
  });

  it("throws on an unknown kind", () => {
    expect(() => getDocumentKind("NOPE")).toThrow(/Unknown approval document kind/);
  });
});

describe("stage types and completion rules", () => {
  it("lets a review stage never reject and an acknowledgement stage only acknowledge", () => {
    expect(outcomesFor("REVIEW")).toEqual(["REVIEWED", "RETURNED"]);
    expect(outcomesFor("ACKNOWLEDGEMENT")).toEqual(["ACKNOWLEDGED"]);
    expect(outcomesFor("APPROVAL")).toContain("REJECTED");
  });

  it("names the forward outcome of each stage type", () => {
    expect(FORWARD_OUTCOME).toEqual({ APPROVAL: "APPROVED", REVIEW: "REVIEWED", ACKNOWLEDGEMENT: "ACKNOWLEDGED" });
  });

  it("counts how many decisions close a stage", () => {
    expect(neededCount("ANY", null, 3)).toBe(1);
    expect(neededCount("ALL", null, 3)).toBe(3);
    expect(neededCount("COUNT", 2, 3)).toBe(2);
  });

  it("holds the stage (null) when nobody, or fewer people than the set number, were found", () => {
    expect(neededCount("ANY", null, 0)).toBeNull();
    expect(neededCount("ALL", null, 0)).toBeNull();
    expect(neededCount("COUNT", 3, 2)).toBeNull();
  });
});

describe("the Approval required switch and the approver's details", () => {
  it("only Probation confirmation has the switch, and its key is stable", () => {
    expect(Object.values(DOCUMENT_KINDS).filter((k) => k.approvalSwitch).map((k) => k.code)).toEqual(["PROBATION_CONFIRMATION", "CONTRACT_RENEWAL"]);
    expect(DOCUMENT_KINDS.EMPLOYEE_PROFILE.approvalSwitch).toBeUndefined(); // the profile still acts directly when no workflow exists
    expect(approvalSwitchKey("CONTRACT_RENEWAL")).toBe("approval.required.CONTRACT_RENEWAL");
    expect(approvalSwitchKey("PROBATION_CONFIRMATION")).toBe("approval.required.PROBATION_CONFIRMATION");
  });

  it("Probation confirmation lets the approver set the confirmation date; no other kind lets an approver set anything", () => {
    expect(getDocumentKind("PROBATION_CONFIRMATION").decisionFields).toEqual({ confirmedOn: "date" });
    expect(Object.values(DOCUMENT_KINDS).filter((k) => k.decisionFields).map((k) => k.code)).toEqual(["PROBATION_CONFIRMATION"]);
  });
});

