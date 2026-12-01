import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/numbering-series/services/numberingService", () => ({ numberingService: { issue: vi.fn() } }));
vi.mock("@/features/visit/services/visitService", () => ({ visitService: { createVisit: vi.fn() } }));
vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn() }));
vi.mock("@/features/hr-master/repositories/hrMasterRepository", () => ({ listActiveRows: vi.fn(async () => []), listActiveLocalitiesOf: vi.fn(async () => []), listActiveLocalitiesByPincode: vi.fn(async () => []) }));
vi.mock("@/lib/storage/patient-photos", () => ({ savePatientPhoto: vi.fn(), readPatientPhoto: vi.fn(), removePatientPhoto: vi.fn() }));
vi.mock("@/features/patient/repositories/patientRepository", () => ({
  insertPatient: vi.fn(),
  getPatientById: vi.fn(),
  updateDemographics: vi.fn(),
  updateMedicalHistory: vi.fn(),
  setPhotoFileName: vi.fn(),
  setIds: vi.fn(),
  getIdCipher: vi.fn(),
  setActive: vi.fn(),
  findDuplicateCandidates: vi.fn(),
  searchPatients: vi.fn(),
}));
vi.mock("@/features/patient/services/patientDocumentService", () => ({ patientDocumentService: { attach: vi.fn(async () => []) } }));
vi.mock("@/lib/profile/profile-crypto", () => ({ encryptValue: vi.fn((v) => `enc(${v})`), decryptValue: vi.fn((v) => String(v)), last4: vi.fn((v) => String(v).slice(-4)) }));
vi.mock("@/lib/auth/sensitive", () => ({ auditSensitiveRead: vi.fn() }));
vi.mock("@/features/patient/repositories/patientDetailRepository", () => ({
  getCurrentAddress: vi.fn(),
  retireCurrentAddress: vi.fn(),
  insertAddress: vi.fn(),
  listContacts: vi.fn(),
  insertContact: vi.fn(),
  updateContact: vi.fn(),
  listAllergies: vi.fn(),
  getAllergy: vi.fn(),
  insertAllergy: vi.fn(),
  updateAllergy: vi.fn(),
}));

const masters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const hrMasters = await import("@/features/hr-master/repositories/hrMasterRepository");
const patients = await import("@/features/patient/repositories/patientRepository");
const details = await import("@/features/patient/repositories/patientDetailRepository");
const photos = await import("@/lib/storage/patient-photos");
const { numberingService } = await import("@/features/numbering-series/services/numberingService");
const { visitService } = await import("@/features/visit/services/visitService");
const { auditService } = await import("@/services/auditService");
const { patientService } = await import("@/features/patient/services/patientService");

const ALL = ["PATIENT.ACCESS", "PATIENT.VIEW", "PATIENT.ADD", "PATIENT.EDIT", "PATIENT.DEACTIVATE", "PATIENT.CLINICAL.EDIT"];
const admin = makeActor({ permissions: ALL });
const reception = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW", "PATIENT.ADD", "PATIENT.EDIT"] });

const validRegister = {
  fullName: "  Ajith   Arjun ",
  dateOfBirth: "1990-05-05",
  gender: "MALE",
  mobileNo: "+91 98470 12345",
  categoryId: 1,
  address: { line1: "12 Temple Road", pincode: "691001" },
  emergencyContact: { contactName: "Meera Arjun", relationshipId: 2, mobileNo: "9000000001" },
  // A registration always books the first consultation.
  consultation: { doctorId: 4, visitDate: "2026-12-01", sessionId: 1, slotStart: null, overLimit: false, payments: [] },
};
const patient = (patch = {}) => ({
  id: 7, campusId: 1, uhid: "UH0000007", fullName: "Ajith Arjun", fullNameSearch: "ajith arjun", dateOfBirth: "1990-05-05", dobIsEstimated: false,
  gender: "MALE", mobileNo: "9847012345", altMobileNo: null, email: null, categoryId: 1, categoryName: "General", photoFileId: null, medicalHistory: null,
  isActive: true, registeredAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  masters.getRow.mockResolvedValue({ id: 1, campus_id: 1, is_active: 1 });
  numberingService.issue.mockResolvedValue({ number: 42, prefix: "UH", formatted: "UH0000042" });
  visitService.createVisit.mockResolvedValue({ visitId: 21, visitNo: "OP0000001", tokenNo: 5 });
  patients.insertPatient.mockResolvedValue(7);
  patients.findDuplicateCandidates.mockResolvedValue([]);
  patients.getPatientById.mockResolvedValue(patient());
  patients.searchPatients.mockResolvedValue({ rows: [patient()], total: 1 });
  details.getCurrentAddress.mockResolvedValue({ id: 1, line1: "12 Temple Road", line2: null, city: null, district: null, state: null, pincode: "691001" });
  details.listContacts.mockResolvedValue([]);
  details.listAllergies.mockResolvedValue([]);
  details.insertAllergy.mockResolvedValue(3);
});

authorizationCases({
  name: "patientService.register",
  right: "PATIENT.ADD",
  call: (actor) => patientService.register(actor, validRegister),
  untouched: () => expect(patients.insertPatient).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "patientService.update",
  right: "PATIENT.EDIT",
  call: (actor) => patientService.update(actor, 7, { ...validRegister }),
  untouched: () => expect(patients.updateDemographics).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "patientService.search",
  right: "PATIENT.VIEW",
  call: (actor) => patientService.search(actor, { q: "" }),
  untouched: () => expect(patients.searchPatients).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "patientService.get",
  right: "PATIENT.VIEW",
  call: (actor) => patientService.get(actor, 7),
  untouched: () => expect(patients.getPatientById).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "patientService.setActive",
  right: "PATIENT.DEACTIVATE",
  call: (actor) => patientService.setActive(actor, 7, { isActive: false, reason: "Moved away" }),
  untouched: () => expect(patients.setActive).not.toHaveBeenCalled(),
});
authorizationCases({
  name: "patientService.updateMedicalHistory",
  right: "PATIENT.CLINICAL.EDIT",
  call: (actor) => patientService.updateMedicalHistory(actor, 7, { medicalHistory: "Asthma" }),
  untouched: () => expect(patients.updateMedicalHistory).not.toHaveBeenCalled(),
});

describe("patientService.register", () => {
  it("issues the UHID from the sequence inside the transaction and stores cleaned values", async () => {
    const result = await patientService.register(admin, validRegister);
    expect(result).toEqual({ id: 7, uhid: "UH0000042", visit: { visitId: 21, visitNo: "OP0000001", tokenNo: 5 } });
    expect(numberingService.issue).toHaveBeenCalledWith(TX, { campusId: 1, documentType: "PATIENT_UHID" });
    expect(patients.insertPatient).toHaveBeenCalledWith(
      expect.objectContaining({ uhid: "UH0000042", fullName: "Ajith Arjun", fullNameSearch: "ajith arjun", mobileNo: "9847012345", dobIsEstimated: false, createdBy: admin.id }),
      TX,
    );
    expect(details.insertAddress).toHaveBeenCalledWith(expect.objectContaining({ patientId: 7, line1: "12 Temple Road" }), TX);
    expect(details.insertContact).toHaveBeenCalledWith(expect.objectContaining({ patientId: 7, isPrimary: true, mobileNo: "9000000001" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_REGISTERED", entityId: 7 }), TX);
  });

  it("keeps names and numbers out of the audit values", async () => {
    await patientService.register(admin, validRegister);
    const entry = auditService.record.mock.calls[0][0];
    expect(JSON.stringify(entry)).not.toMatch(/Ajith|9847012345|Temple/);
  });

  it("estimates the birth date when only the age is given", async () => {
    const { dateOfBirth, ...rest } = validRegister;
    await patientService.register(admin, { ...rest, ageYears: 30 });
    expect(patients.insertPatient).toHaveBeenCalledWith(expect.objectContaining({ dobIsEstimated: true, dateOfBirth: expect.stringMatching(/^\d{4}-01-01$/) }), TX);
  });

  it("asks for the date of birth or the age", async () => {
    const { dateOfBirth, ...rest } = validRegister;
    await expect(patientService.register(admin, rest)).rejects.toMatchObject({ name: "ZodError" });
    expect(patients.insertPatient).not.toHaveBeenCalled();
  });

  it("refuses a bad mobile number before touching the database", async () => {
    await expect(patientService.register(admin, { ...validRegister, mobileNo: "12345" })).rejects.toMatchObject({ name: "ZodError" });
    expect(patients.findDuplicateCandidates).not.toHaveBeenCalled();
  });

  it("refuses an unknown or inactive category", async () => {
    masters.getRow.mockResolvedValue({ id: 1, campus_id: 1, is_active: 0 });
    await expect(patientService.register(admin, validRegister)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    masters.getRow.mockResolvedValue({ id: 1, campus_id: 99, is_active: 1 });
    await expect(patientService.register(admin, validRegister)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(patients.insertPatient).not.toHaveBeenCalled();
  });

  it("needs the clinical right to save allergies or history, and reception does not have it", async () => {
    await expect(patientService.register(reception, { ...validRegister, allergies: [{ allergen: "Penicillin" }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(patientService.register(reception, { ...validRegister, medicalHistory: "Asthma" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(patients.insertPatient).not.toHaveBeenCalled();
    await patientService.register(admin, { ...validRegister, allergies: [{ allergen: "Penicillin", severity: "SEVERE" }] });
    expect(details.insertAllergy).toHaveBeenCalledWith(expect.objectContaining({ patientId: 7, allergen: "Penicillin", severity: "SEVERE", notedBy: admin.id }), TX);
  });

  describe("duplicates", () => {
    const sameMobileAndName = patient({ id: 5, uhid: "UH0000005" });

    it("stops on a strong match until the user confirms", async () => {
      patients.findDuplicateCandidates.mockResolvedValue([sameMobileAndName]);
      await expect(patientService.register(admin, validRegister)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("UH0000005") });
      expect(patients.insertPatient).not.toHaveBeenCalled();
    });

    it("registers anyway when confirmed, and audits the override", async () => {
      patients.findDuplicateCandidates.mockResolvedValue([sameMobileAndName]);
      await patientService.register(admin, { ...validRegister, confirmDuplicate: true });
      expect(patients.insertPatient).toHaveBeenCalled();
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_DUPLICATE_CONFIRMED" }), TX);
    });

    it("does not stop for a shared phone with a different name", async () => {
      patients.findDuplicateCandidates.mockResolvedValue([patient({ id: 5, uhid: "UH0000005", fullName: "Meera Arjun", fullNameSearch: "meera arjun" })]);
      await patientService.register(admin, validRegister);
      expect(patients.insertPatient).toHaveBeenCalled();
    });

    it("checkDuplicates lists matches without clinical data", async () => {
      patients.findDuplicateCandidates.mockResolvedValue([{ ...sameMobileAndName, medicalHistory: "secret" }]);
      const found = await patientService.checkDuplicates(reception, { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05" });
      expect(found).toEqual([expect.objectContaining({ uhid: "UH0000005", level: "STRONG" })]);
      expect(JSON.stringify(found)).not.toContain("secret");
    });
  });
});

describe("patientService.update", () => {
  it("does not show a patient of another campus", async () => {
    patients.getPatientById.mockResolvedValue(patient({ campusId: 99 }));
    await expect(patientService.update(admin, 7, validRegister)).rejects.toMatchObject({ code: "PATIENT_NOT_FOUND" });
  });

  it("audits the names of the changed fields, and writes nothing when nothing changed", async () => {
    await patientService.update(admin, 7, { ...validRegister, fullName: "Ajith Arjun", mobileNo: "9847012345", emergencyContact: null });
    expect(patients.updateDemographics).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();

    await patientService.update(admin, 7, { ...validRegister, mobileNo: "9847099999", emergencyContact: null });
    expect(patients.updateDemographics).toHaveBeenCalledWith(7, expect.objectContaining({ mobileNo: "9847099999", updatedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_UPDATED", newValues: { changedFields: "mobileNo" } }), TX);
  });

  it("keeps the old address as history when the address changes", async () => {
    await patientService.update(admin, 7, { ...validRegister, address: { line1: "New house" }, emergencyContact: null });
    expect(details.retireCurrentAddress).toHaveBeenCalledWith(7, TX);
    expect(details.insertAddress).toHaveBeenCalledWith(expect.objectContaining({ patientId: 7, line1: "New house" }), TX);
  });
});

describe("patientService.setActive", () => {
  it("needs a reason to deactivate, not to reactivate", async () => {
    await expect(patientService.setActive(admin, 7, { isActive: false })).rejects.toMatchObject({ name: "ZodError" });
    patients.getPatientById.mockResolvedValue(patient({ isActive: false }));
    await patientService.setActive(admin, 7, { isActive: true });
    expect(patients.setActive).toHaveBeenCalledWith(7, true, admin.id, TX);
  });

  it("deactivates, never deletes, and audits the reason", async () => {
    await patientService.setActive(admin, 7, { isActive: false, reason: "Moved away" });
    expect(patients.setActive).toHaveBeenCalledWith(7, false, admin.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_DEACTIVATED" }), TX);
  });
});

describe("patientService.updateAllergy", () => {
  it("deactivates an allergy by flag and keeps the row", async () => {
    details.getAllergy.mockResolvedValue({ id: 3, patientId: 7, allergen: "Penicillin", isActive: true });
    await patientService.updateAllergy(admin, 7, 3, { allergen: "Penicillin", isActive: false });
    expect(details.updateAllergy).toHaveBeenCalledWith(3, expect.objectContaining({ isActive: false }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_ALLERGY_DEACTIVATED" }), TX);
  });

  it("refuses an allergy that belongs to another patient", async () => {
    details.getAllergy.mockResolvedValue({ id: 3, patientId: 8, allergen: "Dust", isActive: true });
    await expect(patientService.updateAllergy(admin, 7, 3, { allergen: "Dust", isActive: true })).rejects.toMatchObject({ code: "ALLERGY_NOT_FOUND" });
    expect(details.updateAllergy).not.toHaveBeenCalled();
  });
});

describe("patientService.search and get", () => {
  it("searches by UHID, mobile or name words and returns one page", async () => {
    await patientService.search(reception, { q: "uh0000007" });
    expect(patients.searchPatients).toHaveBeenLastCalledWith(expect.objectContaining({ uhid: "UH0000007", isActive: true, limit: 25, offset: 0 }));
    await patientService.search(reception, { q: "98470", page: 3 });
    expect(patients.searchPatients).toHaveBeenLastCalledWith(expect.objectContaining({ mobilePrefix: "98470", offset: 50 }));
    await patientService.search(reception, { q: "ajith arj", status: "all" });
    expect(patients.searchPatients).toHaveBeenLastCalledWith(expect.objectContaining({ nameTokens: ["ajith", "arj"], isActive: null }));
  });

  it("refuses a search too short to be bounded", async () => {
    await expect(patientService.search(reception, { q: "aj" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(patients.searchPatients).not.toHaveBeenCalled();
  });

  it("searches only digits as the number of a UHID (and from 4 digits also as a mobile prefix)", async () => {
    await patientService.search(reception, { q: "10" });
    expect(patients.searchPatients).toHaveBeenLastCalledWith(expect.objectContaining({ uhidNumber: "10", mobilePrefix: null }));
    await patientService.search(reception, { q: "98470" });
    expect(patients.searchPatients).toHaveBeenLastCalledWith(expect.objectContaining({ uhidNumber: "98470", mobilePrefix: "98470" }));
  });

  it("gives the edit form the patient, the current address and the primary contact, for the edit right only", async () => {
    details.listContacts.mockResolvedValue([{ id: 1, contactName: "Meera Arjun", relationshipId: 2 }]);
    const record = await patientService.getForEdit(reception, 7);
    expect(record.patient.uhid).toBe("UH0000007");
    expect(record.address.line1).toBe("12 Temple Road");
    expect(record.contact).toMatchObject({ contactName: "Meera Arjun" });
    expect(auditService.recordSafe).not.toHaveBeenCalled();

    const viewer = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW"] });
    await expect(patientService.getForEdit(viewer, 7)).rejects.toMatchObject({ code: "FORBIDDEN" });
    patients.getPatientById.mockResolvedValue(patient({ campusId: 99 }));
    await expect(patientService.getForEdit(reception, 7)).rejects.toMatchObject({ code: "PATIENT_NOT_FOUND" });
  });

  it("audits opening a record", async () => {
    const record = await patientService.get(reception, 7);
    expect(record.patient.uhid).toBe("UH0000007");
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_VIEWED", entityId: 7 }));
  });
});

describe("patientService.update — emergency contact and duplicates", () => {
  const primary = { id: 1, contactName: "Meera Arjun", relationshipId: 2, mobileNo: "9000000001", isPrimary: true, isActive: true };

  it("takes the emergency contact off the record when asked, keeping the row inactive", async () => {
    details.listContacts.mockResolvedValue([primary]);
    await patientService.update(admin, 7, { ...validRegister, emergencyContact: null, removeEmergencyContact: true });
    expect(details.updateContact).toHaveBeenCalledWith(1, expect.objectContaining({ isActive: false, contactName: "Meera Arjun", updatedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ newValues: { changedFields: expect.stringContaining("emergencyContact") } }), TX);
  });

  it("leaves the contact alone when it is just left blank", async () => {
    details.listContacts.mockResolvedValue([primary]);
    await patientService.update(admin, 7, { ...validRegister, mobileNo: "9847012345", emergencyContact: null });
    expect(details.updateContact).not.toHaveBeenCalled();
  });

  it("does not offer the patient being edited as its own duplicate", async () => {
    patients.findDuplicateCandidates.mockResolvedValue([patient({ id: 7 }), patient({ id: 5, uhid: "UH0000005" })]);
    const found = await patientService.checkDuplicates(reception, { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05", excludePatientId: 7 });
    expect(found.map((d) => d.uhid)).toEqual(["UH0000005"]);
  });

  it("lets a user who may only edit run the duplicate check", async () => {
    const editor = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW", "PATIENT.EDIT"] });
    await expect(patientService.checkDuplicates(editor, { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05" })).resolves.toEqual([]);
    const viewer = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW"] });
    await expect(patientService.checkDuplicates(viewer, { fullName: "Ajith Arjun", mobileNo: "9847012345", dateOfBirth: "1990-05-05" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("patientService — resolved allergies", () => {
  it("returns the active allergies for the alert and the resolved ones separately", async () => {
    details.listAllergies.mockResolvedValue([
      { id: 1, patientId: 7, allergen: "Dust", isActive: true },
      { id: 2, patientId: 7, allergen: "Penicillin", isActive: false },
    ]);
    const record = await patientService.get(reception, 7);
    expect(details.listAllergies).toHaveBeenCalledWith(7, { activeOnly: false });
    expect(record.allergies.map((a) => a.allergen)).toEqual(["Dust"]);
    expect(record.resolvedAllergies.map((a) => a.allergen)).toEqual(["Penicillin"]);
  });

  it("reactivates a resolved allergy and audits it as reactivated", async () => {
    details.getAllergy.mockResolvedValue({ id: 3, patientId: 7, allergen: "Penicillin", isActive: false });
    await patientService.updateAllergy(admin, 7, 3, { allergen: "Penicillin", isActive: true });
    expect(details.updateAllergy).toHaveBeenCalledWith(3, expect.objectContaining({ isActive: true }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_ALLERGY_REACTIVATED" }), TX);
  });
});

describe("patientService — photo", () => {
  const jpeg = (size = 2000) => new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(size).fill(1)])], "photo.jpg", { type: "image/jpeg" });
  const photoEditor = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW", "PATIENT.PHOTO.EDIT"] });

  authorizationCases({
    name: "patientService.setPhoto",
    right: "PATIENT.PHOTO.EDIT",
    call: (actor) => patientService.setPhoto(actor, 7, jpeg()),
    untouched: () => expect(photos.savePatientPhoto).not.toHaveBeenCalled(),
  });

  it("stores a JPEG under a generated name, points the patient at it and audits it", async () => {
    const result = await patientService.setPhoto(photoEditor, 7, jpeg());
    expect(result.fileName).toMatch(/^7-[a-f0-9]{16}\.jpg$/);
    expect(photos.savePatientPhoto).toHaveBeenCalledWith(result.fileName, expect.any(Buffer));
    expect(patients.setPhotoFileName).toHaveBeenCalledWith(7, result.fileName, photoEditor.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "PATIENT_PHOTO_CHANGED" }), TX);
    expect(photos.removePatientPhoto).not.toHaveBeenCalled();
  });

  it("removes the previous file after a new one is saved", async () => {
    patients.getPatientById.mockResolvedValue(patient({ photoFileName: "7-0123456789abcdef.jpg" }));
    await patientService.setPhoto(photoEditor, 7, jpeg());
    expect(photos.removePatientPhoto).toHaveBeenCalledWith("7-0123456789abcdef.jpg");
  });

  it("decides the type from the bytes, and refuses a renamed file or an oversized one", async () => {
    const notAnImage = new File([new Uint8Array(500)], "photo.jpg", { type: "image/jpeg" });
    await expect(patientService.setPhoto(photoEditor, 7, notAnImage)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(patientService.setPhoto(photoEditor, 7, jpeg(1024 * 1024 + 10))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(patientService.setPhoto(photoEditor, 7, null)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(photos.savePatientPhoto).not.toHaveBeenCalled();
  });

  it("deletes the stored file again when the database write fails", async () => {
    patients.setPhotoFileName.mockRejectedValueOnce(new Error("db down"));
    await expect(patientService.setPhoto(photoEditor, 7, jpeg())).rejects.toThrow("db down");
    expect(photos.removePatientPhoto).toHaveBeenCalledTimes(1);
  });

  it("removes a photo, and does nothing when there is none", async () => {
    await patientService.removePhoto(photoEditor, 7);
    expect(patients.setPhotoFileName).not.toHaveBeenCalled();
    patients.getPatientById.mockResolvedValue(patient({ photoFileName: "7-0123456789abcdef.jpg" }));
    await patientService.removePhoto(photoEditor, 7);
    expect(patients.setPhotoFileName).toHaveBeenCalledWith(7, null, photoEditor.id, TX);
    expect(photos.removePatientPhoto).toHaveBeenCalledWith("7-0123456789abcdef.jpg");
  });

  it("reads a photo for anyone who may view the patient, with the type taken from the file name", async () => {
    patients.getPatientById.mockResolvedValue(patient({ photoFileName: "7-0123456789abcdef.png" }));
    photos.readPatientPhoto.mockResolvedValue(Buffer.from([1, 2, 3]));
    const photo = await patientService.readPhoto(reception, 7);
    expect(photo.mime).toBe("image/png");
    patients.getPatientById.mockResolvedValue(patient({ campusId: 99, photoFileName: "7-0123456789abcdef.png" }));
    await expect(patientService.readPhoto(reception, 7)).rejects.toMatchObject({ code: "PATIENT_NOT_FOUND" });
  });

  it("returns nothing when there is no photo", async () => {
    expect(await patientService.readPhoto(reception, 7)).toBeNull();
  });
});

describe("patientService.register — with the consultation", () => {
  const consultation = { doctorId: 4, visitDate: "2026-12-01", sessionId: 1, slotStart: null, overLimit: false, payments: [{ mode: "CASH", amount: "400.00", reference: null }] };

  it("books the visit in the same transaction, as part of a registration, and returns it", async () => {
    visitService.createVisit.mockResolvedValue({ visitId: 21, visitNo: "OP0000001", tokenNo: 5 });
    const result = await patientService.register(admin, { ...validRegister, consultation });
    expect(visitService.createVisit).toHaveBeenCalledWith(
      TX,
      admin,
      expect.objectContaining({ patient: { id: 7, categoryId: 1, campusId: 1 }, withRegistration: true, input: expect.objectContaining({ doctorId: 4, sessionId: 1 }) }),
    );
    expect(result).toEqual({ id: 7, uhid: "UH0000042", visit: { visitId: 21, visitNo: "OP0000001", tokenNo: 5 } });
  });

  it("will not register without the first consultation, so no registration is ever left without its visit and fee", async () => {
    const { consultation: _omit, ...without } = validRegister;
    await expect(patientService.register(admin, without)).rejects.toMatchObject({ name: "ZodError" });
    await expect(patientService.register(admin, { ...without, consultation: null })).rejects.toMatchObject({ name: "ZodError" });
    expect(patients.insertPatient).not.toHaveBeenCalled();
    expect(visitService.createVisit).not.toHaveBeenCalled();
  });

  it("lets a refused booking (a full session, a missing fee) undo the registration by throwing out of the transaction", async () => {
    visitService.createVisit.mockRejectedValue(Object.assign(new Error("All 30 tokens of this session are given."), { code: "SESSION_FULL" }));
    await expect(patientService.register(admin, { ...validRegister, consultation })).rejects.toMatchObject({ code: "SESSION_FULL" });
  });

  it("validates the consultation before touching the database", async () => {
    await expect(patientService.register(admin, { ...validRegister, consultation: { ...consultation, doctorId: "x" } })).rejects.toMatchObject({ name: "ZodError" });
    expect(patients.insertPatient).not.toHaveBeenCalled();
  });
});

describe("patientService.localities (the address boxes)", () => {
  it("returns the cities / towns of the district asked for, with a blank pincode when it has none", async () => {
    hrMasters.listActiveLocalitiesOf.mockResolvedValue([{ name: "Kakkanad", pincode: "682030" }, { name: "Edanad", pincode: null }]);
    const rows = await patientService.localities(reception, { state: " Kerala ", district: "Ernakulam" });
    expect(hrMasters.listActiveLocalitiesOf).toHaveBeenCalledWith(reception.activeCampusId, "Kerala", "Ernakulam");
    expect(rows).toEqual([{ name: "Kakkanad", pincode: "682030" }, { name: "Edanad", pincode: "" }]);
  });

  it("needs a state and a district, and the right to register or edit patients", async () => {
    await expect(patientService.localities(reception, { state: "Kerala", district: "  " })).rejects.toMatchObject({ name: "ZodError" });
    const viewer = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW"] });
    await expect(patientService.localities(viewer, { state: "Kerala", district: "Ernakulam" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("patientService.localitiesByPincode (the pincode box)", () => {
  it("returns the places that have the pincode, with their district and state", async () => {
    hrMasters.listActiveLocalitiesByPincode.mockResolvedValue([{ name: "Kakkanad", pincode: "682030", district: "Ernakulam", state: "Kerala" }]);
    const rows = await patientService.localitiesByPincode(reception, { pincode: " 682030 " });
    expect(hrMasters.listActiveLocalitiesByPincode).toHaveBeenCalledWith(reception.activeCampusId, "682030");
    expect(rows).toEqual([{ name: "Kakkanad", pincode: "682030", district: "Ernakulam", state: "Kerala" }]);
  });

  it("refuses anything that is not a 6 digit pincode, and a user who cannot register or edit patients", async () => {
    for (const pincode of ["", "12345", "0123456", "02345A", "012345"]) await expect(patientService.localitiesByPincode(reception, { pincode }), pincode).rejects.toMatchObject({ name: "ZodError" });
    const viewer = makeActor({ permissions: ["PATIENT.ACCESS", "PATIENT.VIEW"] });
    await expect(patientService.localitiesByPincode(viewer, { pincode: "682030" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
