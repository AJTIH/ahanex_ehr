import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { EMPTY_VALUES, toRegisterPayload } from "../components/patient-form-payload";
import { patientIdsSchema, newDocumentsSchema, registerPatientSchema } from "../validations/patient-validation";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn(async () => ({ formatted: "UH0000001" })) } }));
vi.mock("@/features/visit/services/visitService", () => ({ visitService: { createVisit: vi.fn(async () => ({ tokenNo: 1 })) } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn(async () => ({ campus_id: 1, is_active: 1 })) }));
vi.mock("@/features/hr-master/repositories/hrMasterRepository", () => ({ listActiveRows: vi.fn(async () => []), listActiveLocalitiesOf: vi.fn(async () => []), listActiveLocalitiesByPincode: vi.fn(async () => []) }));
vi.mock("@/lib/storage/patient-photos", () => ({ savePatientPhoto: vi.fn(), readPatientPhoto: vi.fn(), removePatientPhoto: vi.fn() }));
vi.mock("@/lib/profile/profile-crypto", () => ({ encryptValue: vi.fn((v) => `enc(${v})`), decryptValue: vi.fn((v) => String(v).replace(/^enc\((.*)\)$/, "$1")), last4: vi.fn((v) => String(v).slice(-4)) }));
vi.mock("@/lib/auth/sensitive", () => ({ auditSensitiveRead: vi.fn() }));
vi.mock("@/features/patient/services/patientDocumentService", () => ({ patientDocumentService: { attach: vi.fn(async () => []) } }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({
  insertPatient: vi.fn(async () => 7),
  getPatientById: vi.fn(),
  updateDemographics: vi.fn(),
  setIds: vi.fn(),
  getIdCipher: vi.fn(),
  findDuplicateCandidates: vi.fn(async () => []),
}));
vi.mock("@/features/patient/repositories/patientDetailRepository", () => ({
  getCurrentAddress: vi.fn(),
  retireCurrentAddress: vi.fn(),
  insertAddress: vi.fn(),
  listContacts: vi.fn(async () => []),
  insertContact: vi.fn(),
  updateContact: vi.fn(),
  insertAllergy: vi.fn(),
}));

const patients = await import("@/features/patient/repositories/patientRepository");
const details = await import("@/features/patient/repositories/patientDetailRepository");
const { auditService } = await import("@/services/auditService");
const { auditSensitiveRead } = await import("@/lib/auth/sensitive");
const { patientDocumentService } = await import("@/features/patient/services/patientDocumentService");
const { patientService } = await import("@/features/patient/services/patientService");

const base = {
  fullName: "Ajith Arjun",
  dateOfBirth: "1990-05-05",
  gender: "MALE",
  mobileNo: "9847012345",
  categoryId: 1,
  address: { line1: "12 Temple Road" },
  consultation: { doctorId: 4, visitDate: "2026-12-01", sessionId: 1, slotStart: null, overLimit: false, payments: [] },
};
const clinician = makeActor({ permissions: ["PATIENT.VIEW", "PATIENT.ADD", "PATIENT.EDIT", "PATIENT.ID.VIEW"] });
const clerk = makeActor({ permissions: ["PATIENT.VIEW", "PATIENT.ADD", "PATIENT.EDIT"] });

beforeEach(() => vi.clearAllMocks());

describe("patientIdsSchema", () => {
  it("ignores spaces and hyphens and keeps only valid numbers", () => {
    const ok = patientIdsSchema.parse({ aadhaar: "2345 6789 0123", abha: "12-3456-7890-1234", otherIdType: "PASSPORT", otherIdNo: "p 1234567" });
    expect(ok).toEqual({ aadhaar: "234567890123", abha: "12345678901234", otherIdType: "PASSPORT", otherIdNo: "P1234567" });
  });

  it("treats blanks as not given", () => {
    expect(patientIdsSchema.parse({ aadhaar: "", abha: "", otherIdType: "", otherIdNo: "" })).toEqual({ aadhaar: null, abha: null, otherIdType: null, otherIdNo: null });
  });

  it("refuses a short Aadhaar, an ABHA of the wrong length, and an ID number without its type", () => {
    expect(patientIdsSchema.safeParse({ aadhaar: "1234" }).success).toBe(false);
    expect(patientIdsSchema.safeParse({ aadhaar: "123456789012" }).success).toBe(false); // starts with 1
    expect(patientIdsSchema.safeParse({ abha: "123" }).success).toBe(false);
    expect(patientIdsSchema.safeParse({ otherIdNo: "AB12345" }).success).toBe(false);
  });
});

describe("newDocumentsSchema", () => {
  it("needs a file and a type for each document, and at most ten", () => {
    expect(newDocumentsSchema.safeParse([{ fileId: 3, docType: "ID_PROOF" }]).success).toBe(true);
    expect(newDocumentsSchema.safeParse([{ fileId: 3 }]).success).toBe(false);
    expect(newDocumentsSchema.safeParse(Array.from({ length: 11 }, (_, i) => ({ fileId: i + 1, docType: "OTHER" }))).success).toBe(false);
  });
});

describe("form payload", () => {
  it("sends the identifiers and the uploaded documents, blank ones as null", () => {
    const payload = toRegisterPayload({
      ...EMPTY_VALUES,
      ...base,
      categoryId: "1",
      ids: { aadhaar: "234567890123", abha: "", otherIdType: "", otherIdNo: "" },
      documents: [{ fileId: 9, name: "a.pdf", docType: "ID_PROOF", title: "" }],
    });
    expect(payload.ids).toEqual({ aadhaar: "234567890123", abha: null, otherIdType: null, otherIdNo: null });
    expect(payload.documents).toEqual([{ fileId: 9, docType: "ID_PROOF", title: null }]);
    expect(registerPatientSchema.safeParse(payload).success).toBe(true);
  });
});

describe("patientService.register — statutory identifiers and documents", () => {
  it("stores the numbers encrypted with their last four, attaches the documents in the same transaction and audits names only", async () => {
    await patientService.register(clerk, { ...base, ids: { aadhaar: "234567890123" }, documents: [{ fileId: 9, docType: "ID_PROOF" }] });
    const [id, columns, by, conn] = patients.setIds.mock.calls[0];
    expect(id).toBe(7);
    expect(columns).toEqual({ aadhaar_enc: "enc(234567890123)", aadhaar_last4: "0123" });
    expect(by).toBe(clerk.id);
    expect(conn).toBe(TX);
    expect(patientDocumentService.attach).toHaveBeenCalledWith(clerk, TX, { id: 7 }, [{ fileId: 9, docType: "ID_PROOF", title: null }]);
    const registered = auditService.record.mock.calls.find(([entry]) => entry.eventType === "PATIENT_REGISTERED")[0];
    expect(JSON.stringify(registered)).not.toContain("234567890123");
    expect(registered.newValues.idsGiven).toBe("aadhaar");
  });
});

describe("patientService.update — statutory identifiers", () => {
  const before = { id: 5, campusId: Number(clerk.activeCampusId), uhid: "UH1", fullName: "Ajith Arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false, gender: "MALE", mobileNo: "9847012345", altMobileNo: null, email: null, categoryId: 1 };
  beforeEach(() => {
    patients.getPatientById.mockResolvedValue(before);
    details.getCurrentAddress.mockResolvedValue({ line1: "12 Temple Road", line2: null, city: null, district: null, state: null, pincode: null });
  });

  it("keeps a stored number when the box is left blank, replaces it when typed, removes it when asked", async () => {
    await patientService.update(clerk, 5, { ...base, ids: { abha: "12345678901234" }, clearIds: ["aadhaar"] });
    const [, columns] = patients.setIds.mock.calls[0];
    expect(columns).toEqual({ aadhaar_enc: null, aadhaar_last4: null, abha_enc: "enc(12345678901234)", abha_last4: "1234" });
    const updated = auditService.record.mock.calls.find(([entry]) => entry.eventType === "PATIENT_UPDATED")[0];
    expect(updated.newValues.changedFields).toContain("id:aadhaar");
    expect(JSON.stringify(updated)).not.toContain("12345678901234");
  });

  it("writes nothing when no identifier is given", async () => {
    await patientService.update(clerk, 5, { ...base });
    expect(patients.setIds).not.toHaveBeenCalled();
  });
});

describe("patientService.revealId", () => {
  it("needs PATIENT.ID.VIEW", async () => {
    await expect(patientService.revealId(clerk, 5, "aadhaar")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(patients.getIdCipher).not.toHaveBeenCalled();
  });

  it("returns the number once and audits the read without the value", async () => {
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: Number(clinician.activeCampusId), uhid: "UH1" });
    patients.getIdCipher.mockResolvedValue({ cipher: "enc(234567890123)", otherIdType: null });
    expect(await patientService.revealId(clinician, 5, "aadhaar")).toEqual({ value: "234567890123" });
    expect(auditSensitiveRead).toHaveBeenCalledWith(clinician, { entityType: "patients", entityId: 5, fields: ["patient_id:aadhaar"] }, TX);
  });

  it("refuses an unknown field and a number that is not on file", async () => {
    patients.getPatientById.mockResolvedValue({ id: 5, campusId: Number(clinician.activeCampusId), uhid: "UH1" });
    await expect(patientService.revealId(clinician, 5, "pan")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    patients.getIdCipher.mockResolvedValue({ cipher: null });
    await expect(patientService.revealId(clinician, 5, "abha")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
