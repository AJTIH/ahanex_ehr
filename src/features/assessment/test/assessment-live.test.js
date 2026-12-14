import { describe, expect, it } from "vitest";
import { liveFromAssessment } from "../rules/assessment-live";

describe("liveFromAssessment", () => {
  it("is empty for a visit with no assessment", () => {
    const l = liveFromAssessment(null);
    expect(l).toMatchObject({ doneCount: 0, vitalsCount: 0, allergyState: "NOT_VERIFIED", fallRisk: null });
    expect(l.flags).toEqual([]);
    expect(l.total).toBe(8);
  });

  it("marks the filled sections and counts the pregnancy section only when it is shown", () => {
    const v = { complaints: [{ complaint: "Fever" }], pulse: "72", hxDiabetes: true, nursingObservations: "Calm", allergyDrug: "NO", allergyFood: "NO", allergyOther: "NO" };
    const l = liveFromAssessment(v, { showPregnancy: true });
    expect(l.done).toMatchObject({ "assess-complaints": true, "assess-vitals": true, "assess-history": true, "assess-allergy": true, "assess-notes": true, "assess-pain": false, "assess-pregnancy": false });
    expect(l.total).toBe(9);
    expect(l.doneCount).toBe(5);
    expect(l.allergyState).toBe("NONE");
  });

  it("flags an abnormal vital sign and lists a recorded allergy", () => {
    const l = liveFromAssessment({ pulse: "160", allergyDrug: "YES", allergyDrugDetails: "Penicillin", allergyFood: "NO", allergyOther: "NO" });
    expect(l.flags.map((f) => f.key)).toContain("pulse");
    expect(l.allergyState).toBe("PRESENT");
    expect(l.allergyLines).toEqual(["Medicine: Penicillin"]);
  });
});
