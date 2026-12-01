import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as patientRepository from "@/features/patient/repositories/patientRepository";
import * as detailRepository from "@/features/patient/repositories/patientDetailRepository";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let USER;
let CATEGORY;
let RELATION;
beforeAll(async () => {
  CAMPUS = await campusId();
  USER = await createUserWithRole({ roleCode: "VIEWER" });
  const [[category]] = await db.query("SELECT id FROM patient_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  const [[relation]] = await db.query("SELECT id FROM relationships WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  CATEGORY = Number(category.id);
  RELATION = Number(relation.id);
});
afterAll(closePool);

let counter = 0;
const uhid = () => `T${Date.now().toString(36).slice(-6)}${(++counter).toString(36)}`.toUpperCase().slice(0, 20);
const mobile = () => `9${String(Date.now() % 100000000).padStart(8, "0")}${counter % 10}`;

const newPatient = (patch = {}) => ({
  campusId: CAMPUS, uhid: uhid(), fullName: "Test Patient", fullNameSearch: `test patient ${unique("x").toLowerCase()}`, dateOfBirth: "1990-05-05",
  dobIsEstimated: false, gender: "FEMALE", mobileNo: mobile(), categoryId: CATEGORY, createdBy: USER, ...patch,
});

// The repositories' SQL against the real schema (migration 0087).
describe("patientRepository on MySQL", () => {
  it("round-trips a patient, with the birth date as a plain date string", async () => {
    const data = newPatient({ altMobileNo: "9000000001", email: "p@example.com", medicalHistory: "Asthma" });
    const id = await patientRepository.insertPatient(data);
    expect(await patientRepository.getPatientById(id)).toMatchObject({
      id, uhid: data.uhid, fullName: "Test Patient", dateOfBirth: "1990-05-05", dobIsEstimated: false, gender: "FEMALE",
      mobileNo: data.mobileNo, altMobileNo: "9000000001", categoryId: CATEGORY, medicalHistory: "Asthma", isActive: true, photoFileName: null,
    });
    expect((await patientRepository.getPatientByUhid(CAMPUS, data.uhid)).id).toBe(id);
  });

  it("keeps the UHID unique within the campus", async () => {
    const data = newPatient();
    await patientRepository.insertPatient(data);
    await expect(patientRepository.insertPatient(newPatient({ uhid: data.uhid }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("updates demographics, the medical history and the active flag separately", async () => {
    const data = newPatient();
    const id = await patientRepository.insertPatient(data);
    await patientRepository.updateDemographics(id, { ...data, fullName: "Changed Name", fullNameSearch: "changed name", updatedBy: USER });
    await patientRepository.updateMedicalHistory(id, "Diabetes", USER);
    await patientRepository.setActive(id, false, USER);
    expect(await patientRepository.getPatientById(id)).toMatchObject({ fullName: "Changed Name", medicalHistory: "Diabetes", isActive: false });
  });

  it("finds duplicate candidates by mobile or by birth date", async () => {
    const data = newPatient({ dateOfBirth: "1951-03-03" });
    const id = await patientRepository.insertPatient(data);
    const byMobile = await patientRepository.findDuplicateCandidates({ campusId: CAMPUS, mobileNo: data.mobileNo, dateOfBirth: "2000-01-01" });
    expect(byMobile.map((p) => p.id)).toContain(id);
    const byDob = await patientRepository.findDuplicateCandidates({ campusId: CAMPUS, mobileNo: "0000000000", dateOfBirth: "1951-03-03" });
    expect(byDob.map((p) => p.id)).toContain(id);
  });

  it("searches by UHID, by the start of a mobile number and by name words, and pages the result", async () => {
    const word = `zq${Date.now().toString(36).slice(-6)}`;
    const data = newPatient({ fullName: `${word} Searchable`, fullNameSearch: `${word} searchable` });
    const id = await patientRepository.insertPatient(data);
    expect((await patientRepository.searchPatients({ campusId: CAMPUS, uhid: data.uhid })).rows.map((p) => p.id)).toEqual([id]);
    expect((await patientRepository.searchPatients({ campusId: CAMPUS, mobilePrefix: data.mobileNo.slice(0, 8) })).rows.map((p) => p.id)).toContain(id);
    const byName = await patientRepository.searchPatients({ campusId: CAMPUS, nameTokens: [word.slice(0, 5), "search"] });
    expect(byName.rows.map((p) => p.id)).toContain(id);
    expect(byName.total).toBeGreaterThanOrEqual(1);
    const page = await patientRepository.searchPatients({ campusId: CAMPUS, limit: 1, offset: 0 });
    expect(page.rows.length).toBeLessThanOrEqual(1);
  });

  it("filters by the active flag", async () => {
    const data = newPatient();
    const id = await patientRepository.insertPatient(data);
    await patientRepository.setActive(id, false, USER);
    expect((await patientRepository.searchPatients({ campusId: CAMPUS, uhid: data.uhid, isActive: true })).rows).toHaveLength(0);
    expect((await patientRepository.searchPatients({ campusId: CAMPUS, uhid: data.uhid, isActive: false })).rows).toHaveLength(1);
  });
});

describe("patientDetailRepository on MySQL", () => {
  const makePatient = () => patientRepository.insertPatient(newPatient());

  it("keeps one current address and keeps the old ones as history", async () => {
    const patientId = await makePatient();
    await detailRepository.insertAddress({ patientId, line1: "Old street", createdBy: USER });
    await detailRepository.retireCurrentAddress(patientId);
    await detailRepository.insertAddress({ patientId, line1: "New street", pincode: "691001", createdBy: USER });
    expect(await detailRepository.getCurrentAddress(patientId)).toMatchObject({ line1: "New street", pincode: "691001" });
    const [[count]] = await db.query("SELECT COUNT(*) AS n FROM patient_addresses WHERE patient_id = ?", [patientId]);
    expect(Number(count.n)).toBe(2);
  });

  it("refuses a second current address without retiring the first", async () => {
    const patientId = await makePatient();
    await detailRepository.insertAddress({ patientId, line1: "One", createdBy: USER });
    await expect(detailRepository.insertAddress({ patientId, line1: "Two", createdBy: USER })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("stores emergency contacts and lists the primary first, active only by default", async () => {
    const patientId = await makePatient();
    await detailRepository.insertContact({ patientId, contactName: "Second", relationshipId: RELATION, mobileNo: "9000000002", isPrimary: false, createdBy: USER });
    const primary = await detailRepository.insertContact({ patientId, contactName: "First", relationshipId: RELATION, mobileNo: "9000000003", isPrimary: true, createdBy: USER });
    expect((await detailRepository.listContacts(patientId)).map((c) => c.contactName)).toEqual(["First", "Second"]);
    await detailRepository.updateContact(primary, { contactName: "First", relationshipId: RELATION, mobileNo: "9000000003", isPrimary: true, isActive: false, updatedBy: USER });
    expect((await detailRepository.listContacts(patientId)).map((c) => c.contactName)).toEqual(["Second"]);
    expect(await detailRepository.listContacts(patientId, { activeOnly: false })).toHaveLength(2);
  });

  it("deactivates an allergy but keeps the row, and lists severe first", async () => {
    const patientId = await makePatient();
    await detailRepository.insertAllergy({ patientId, allergen: "Dust", severity: "MILD", notedBy: USER });
    const penicillin = await detailRepository.insertAllergy({ patientId, allergen: "Penicillin", reaction: "Rash", severity: "SEVERE", notedBy: USER });
    expect((await detailRepository.listAllergies(patientId)).map((a) => a.allergen)).toEqual(["Penicillin", "Dust"]);
    const before = await detailRepository.getAllergy(penicillin);
    await detailRepository.updateAllergy(penicillin, { ...before, isActive: false, updatedBy: USER });
    expect((await detailRepository.listAllergies(patientId)).map((a) => a.allergen)).toEqual(["Dust"]);
    expect(await detailRepository.getAllergy(penicillin)).toMatchObject({ allergen: "Penicillin", isActive: false });
  });
});

// Statutory identifiers (migration 0104).
describe("patient identifiers on MySQL", () => {
  it("keeps only whether an identifier is on file and its last four; the cipher is read separately", async () => {
    const id = await patientRepository.insertPatient(newPatient());
    await patientRepository.setIds(id, { aadhaar_enc: "v1:x:y:z", aadhaar_last4: "0123", other_id_type: "PASSPORT", other_id_enc: "v1:a:b:c", other_id_last4: "4567" }, USER);
    const patient = await patientRepository.getPatientById(id);
    expect(patient.ids).toEqual({
      aadhaar: { present: true, last4: "0123" },
      abha: { present: false, last4: null },
      otherId: { present: true, last4: "4567", type: "PASSPORT" },
    });
    expect(JSON.stringify(patient)).not.toContain("v1:x:y:z");
    expect((await patientRepository.getIdCipher(id, "aadhaar_enc")).cipher).toBe("v1:x:y:z");
    await patientRepository.setIds(id, { aadhaar_enc: null, aadhaar_last4: null }, USER);
    expect((await patientRepository.getPatientById(id)).ids.aadhaar.present).toBe(false);
    await expect(patientRepository.getIdCipher(id, "full_name")).rejects.toThrow();
  });
});
