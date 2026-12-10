import { describe, expect, it } from "vitest";
import { createAdmissionSchema, documentSchema, reasonSchema, updateAdmissionSchema } from "../validations/ip-admission-validation.js";

const valid = {
  patientId: "9",
  requestId: "",
  bedId: "12",
  admittedDate: "2026-12-05",
  admittedTime: "14:30",
  admissionType: "ELECTIVE",
  admissionSource: "OP",
  departmentId: "5",
  admittingDoctorId: "7",
  consultantDoctorId: "7",
  referringDoctorName: "",
  provisionalDiagnosis: "Pneumonia",
  admissionReason: "Needs IV antibiotics",
  bystanderName: "Anil",
  bystanderRelationshipId: "",
  bystanderMobile: "+91 98765 43210",
  bystanderAddress: "",
  insuranceType: "CASH",
  expectedDischargeDate: "",
};

describe("createAdmissionSchema", () => {
  it("reads the form as typed and cleans the mobile number and the empty boxes", () => {
    const parsed = createAdmissionSchema.parse(valid);
    expect(parsed).toMatchObject({ patientId: 9, requestId: null, departmentId: 5, bystanderMobile: "9876543210", bystanderRelationshipId: null, expectedDischargeDate: null, referringDoctorName: null });
  });

  it("refuses an unknown type, a bad mobile number and a missing reason", () => {
    expect(createAdmissionSchema.safeParse({ ...valid, admissionType: "VIP" }).success).toBe(false);
    expect(createAdmissionSchema.safeParse({ ...valid, bystanderMobile: "12345" }).success).toBe(false);
    expect(createAdmissionSchema.safeParse({ ...valid, admissionReason: " " }).success).toBe(false);
    expect(createAdmissionSchema.safeParse({ ...valid, patientId: "" }).success).toBe(false);
  });
});

describe("updateAdmissionSchema", () => {
  it("takes only what can change and drops the rest", () => {
    const parsed = updateAdmissionSchema.parse({ ...valid, departmentId: "99", admissionType: "EMERGENCY" });
    expect(parsed).not.toHaveProperty("departmentId");
    expect(parsed).not.toHaveProperty("admissionType");
    expect(parsed.consultantDoctorId).toBe(7);
  });
});

describe("documentSchema and reasonSchema", () => {
  it("knows the six documents", () => {
    expect(documentSchema.safeParse({ kind: "CONSENT", received: true }).success).toBe(true);
    expect(documentSchema.safeParse({ kind: "PASSPORT", received: true }).success).toBe(false);
  });
  it("needs a reason of a few characters", () => {
    expect(reasonSchema.safeParse({ reason: "ab" }).success).toBe(false);
    expect(reasonSchema.parse({ reason: " Wrong patient " }).reason).toBe("Wrong patient");
  });
});
