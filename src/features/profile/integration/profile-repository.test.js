import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import * as profileRepository from "@/features/profile/repositories/profileRepository";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { makeActor } from "../../../../test-support/actors.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { profileService } = await import("@/features/profile/services/profileService");
const { employeeService } = await import("@/features/employee/services/employeeService");
const employeeRepository = await import("@/features/employee/repositories/employeeRepository");

const TOKEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
let CAMPUS;
let actor;

beforeAll(async () => {
  CAMPUS = await campusId();
  const userId = await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS });
  actor = makeActor({ id: userId, campusId: CAMPUS, permissions: ["HR.PROFILE.VIEW", "HR.PROFILE.EDIT", "HR.EMPLOYEE.VIEW", "HR.EMPLOYEE.EDIT"] });
});
afterAll(closePool);

async function newPerson(label = "Person") {
  const [result] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]);
  return Number(result.insertId);
}

const personalInput = (patch = {}) => ({ dateOfBirth: "1990-05-17", gender: "FEMALE", maritalStatus: "SINGLE", spouseOrGuardian: "", bloodGroupId: null, religionId: null, nationalityId: null, noticePeriodDays: 30, remarks: "", expectedUpdatedAt: null, ...patch });
const address = (patch = {}) => ({ line1: "12 Lake View", line2: "", pincode: "682001", stateId: null, districtId: null, localityId: null, ...patch });

describe("profileRepository.touchSection: the token", () => {
  it("inserts on the first save, moves the token on every later save, and reads back exactly what it returned", async () => {
    const personId = await newPerson();
    expect(await profileRepository.getSectionToken(personId, "PERSONAL")).toBeNull();
    const first = await withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", null, conn));
    expect(first).toMatch(TOKEN);
    expect(await profileRepository.getSectionToken(personId, "PERSONAL")).toBe(first);
    const second = await withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", first, conn));
    expect(second).toMatch(TOKEN);
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
    expect(await profileRepository.listSectionTokens(personId)).toEqual({ PERSONAL: second });
  });

  it("a token is strictly newer even when the clock has not moved (a saved time in the future)", async () => {
    const personId = await newPerson();
    const future = new Date(Date.now() + 60_000).toISOString();
    await db.execute("INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, 'CONTACT', ?)", [personId, future.slice(0, 23).replace("T", " ")]);
    expect(await profileRepository.getSectionToken(personId, "CONTACT")).toBe(future);
    const next = await withTransaction((conn) => profileRepository.touchSection(personId, "CONTACT", future, conn));
    expect(Date.parse(next)).toBe(Date.parse(future) + 1);
  });

  it("refuses a stale token and a first save over an existing token with a conflict", async () => {
    const personId = await newPerson();
    const first = await withTransaction((conn) => profileRepository.touchSection(personId, "LANGUAGES", null, conn));
    await withTransaction((conn) => profileRepository.touchSection(personId, "LANGUAGES", first, conn));
    await expect(withTransaction((conn) => profileRepository.touchSection(personId, "LANGUAGES", first, conn))).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    await expect(withTransaction((conn) => profileRepository.touchSection(personId, "LANGUAGES", null, conn))).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    await expect(withTransaction((conn) => profileRepository.touchSection(personId, "VERIFICATION", first, conn))).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("two connections saving the same section from the same token: exactly one wins", async () => {
    const personId = await newPerson();
    const first = await withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", null, conn));
    const outcomes = await Promise.allSettled([
      withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", first, conn)),
      withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", first, conn)),
    ]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ status: 409 });
  });

  it("two connections making the FIRST save of a section: exactly one wins (the duplicate key is a conflict)", async () => {
    const personId = await newPerson();
    const outcomes = await Promise.allSettled([
      withTransaction((conn) => profileRepository.touchSection(personId, "CONTACT", null, conn)),
      withTransaction((conn) => profileRepository.touchSection(personId, "CONTACT", null, conn)),
    ]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ status: 409 });
  });

  it("one section's save never changes another section's token", async () => {
    const personId = await newPerson();
    const personal = await withTransaction((conn) => profileRepository.touchSection(personId, "PERSONAL", null, conn));
    await withTransaction((conn) => profileRepository.touchSection(personId, "CONTACT", null, conn));
    expect((await profileRepository.listSectionTokens(personId)).PERSONAL).toBe(personal);
  });
});

describe("profileRepository: section data", () => {
  it("person_addresses holds one row per person and kind (UNIQUE): a second upsert replaces, it does not add", async () => {
    const personId = await newPerson();
    await profileRepository.upsertAddress(personId, "PERMANENT", { line1: "First", line2: null, pincode: "682001", userId: null });
    await profileRepository.upsertAddress(personId, "PERMANENT", { line1: "Second", line2: "Near the temple", pincode: null, userId: null });
    await profileRepository.upsertAddress(personId, "PRESENT", { line1: "Flat 4", userId: null });
    const rows = await profileRepository.listAddresses(personId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.kind === "PERMANENT")).toMatchObject({ line1: "Second", line2: "Near the temple", pincode: null });
    await expect(db.execute("INSERT INTO person_addresses (person_id, kind, line1) VALUES (?, 'PERMANENT', 'Dup')", [personId])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the profile row is created once and updated in place; the date of birth reads back as text", async () => {
    const personId = await newPerson();
    expect(await profileRepository.getProfileRow(personId)).toBeNull();
    await profileRepository.ensureProfileRow(personId, null);
    await profileRepository.ensureProfileRow(personId, null);
    await profileRepository.updateProfilePersonal(personId, { dateOfBirth: "1990-05-17", gender: "MALE", maritalStatus: "MARRIED", spouseOrGuardian: "S", noticePeriodDays: 45, remarks: "r", userId: null });
    await profileRepository.updateProfilePhone(personId, { phone: "0474 255 0000", userId: null });
    expect(await profileRepository.getProfileRow(personId)).toMatchObject({ date_of_birth: "1990-05-17", gender: "MALE", marital_status: "MARRIED", notice_period_days: 45, phone: "0474 255 0000", remarks: "r" });
  });

  it("languages: delete then insert replaces the set; the language code is checked by the database", async () => {
    const personId = await newPerson();
    await profileRepository.insertLanguage(personId, { code: "HINDI", canRead: true, canWrite: false, canSpeak: true, userId: null });
    await profileRepository.deleteLanguages(personId);
    await profileRepository.insertLanguage(personId, { code: "OTHER", otherName: "Konkani", canRead: false, canWrite: true, canSpeak: false, userId: null });
    const rows = await profileRepository.listLanguages(personId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ language_code: "OTHER", other_name: "Konkani" });
    expect(Number(rows[0].can_write)).toBe(1);
    await expect(profileRepository.insertLanguage(personId, { code: "KLINGON", userId: null })).rejects.toBeTruthy();
  });

  it("the verification row is upserted", async () => {
    const personId = await newPerson();
    expect(await profileRepository.getVerification(personId)).toBeNull();
    await profileRepository.upsertVerification(personId, { required: true, status: "PENDING", remarks: null, secondLevelRequired: false, secondLevelStatus: null, secondLevelRemarks: null, userId: null });
    await profileRepository.upsertVerification(personId, { required: true, status: "VERIFIED", remarks: "ok", secondLevelRequired: true, secondLevelStatus: "PENDING", secondLevelRemarks: null, userId: null });
    expect(await profileRepository.getVerification(personId)).toMatchObject({ status: "VERIFIED", remarks: "ok", second_level_status: "PENDING" });
  });

  it("updatePersonContact changes only the mobile number and e-mail of the person", async () => {
    const personId = await newPerson("Keep");
    const before = await one("SELECT full_name FROM persons WHERE id = ?", [personId]);
    await profileRepository.updatePersonContact(personId, { mobileNo: "9847012345", email: "a@example.com", userId: null });
    expect(await one("SELECT full_name, mobile_no, email FROM persons WHERE id = ?", [personId])).toMatchObject({ full_name: before.full_name, mobile_no: "9847012345", email: "a@example.com" });
  });
});

describe("profileService on MySQL: a round trip per section and the lock", () => {
  it("personal: first save, read back through get with the new token, a stale save is refused and writes nothing", async () => {
    const personId = await newPerson();
    const empty = await profileService.get(actor, personId);
    expect(empty.personal.updatedAt).toBeNull();
    const saved = await profileService.savePersonal(actor, personId, personalInput());
    expect(saved.updatedAt).toMatch(TOKEN);
    const loaded = await profileService.get(actor, personId);
    expect(loaded.personal).toMatchObject({ dateOfBirth: "1990-05-17", gender: "FEMALE", maritalStatus: "SINGLE", noticePeriodDays: 30, updatedAt: saved.updatedAt });
    // the first loader saves again from its old (null) token: conflict, and the data is what the winner saved
    await expect(profileService.savePersonal(actor, personId, personalInput({ gender: "MALE" }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await profileService.get(actor, personId)).personal.gender).toBe("FEMALE");
    const audits = await db.query("SELECT event_type FROM audit_events WHERE entity_type = 'person_profiles' AND entity_id = ?", [personId]);
    expect(audits[0]).toHaveLength(1);
    // a save from the current token works and moves the token
    const again = await profileService.savePersonal(actor, personId, personalInput({ gender: "MALE", expectedUpdatedAt: saved.updatedAt }));
    expect(Date.parse(again.updatedAt)).toBeGreaterThan(Date.parse(saved.updatedAt));
    // saving the same data again returns the current token and adds no audit row
    const same = await profileService.savePersonal(actor, personId, personalInput({ gender: "MALE", expectedUpdatedAt: again.updatedAt }));
    expect(same.updatedAt).toBe(again.updatedAt);
    const after = await db.query("SELECT event_type FROM audit_events WHERE entity_type = 'person_profiles' AND entity_id = ?", [personId]);
    expect(after[0]).toHaveLength(2);
  });

  it("two people saving the first version of Personal at the same time: one wins, the other gets a conflict, nothing is half-written", async () => {
    const personId = await newPerson();
    const outcomes = await Promise.allSettled([
      profileService.savePersonal(actor, personId, personalInput({ gender: "MALE" })),
      profileService.savePersonal(actor, personId, personalInput({ gender: "FEMALE" })),
    ]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((o) => o.status === "rejected").reason).toMatchObject({ code: "CONFLICT" });
    const winner = outcomes.find((o) => o.status === "fulfilled");
    const loaded = await profileService.get(actor, personId);
    expect(loaded.personal.updatedAt).toBe(winner.value.updatedAt);
    const audits = await db.query("SELECT id FROM audit_events WHERE entity_type = 'person_profiles' AND entity_id = ?", [personId]);
    expect(audits[0]).toHaveLength(1);
  });

  it("contact: mobile and e-mail go to the person, phone to the profile, addresses by kind; the audit holds no values", async () => {
    const personId = await newPerson();
    const saved = await profileService.saveContact(actor, personId, {
      mobileNo: "+91 98470 12345", email: "asha@example.com", phone: "0474 255 0000", permanent: address(), present: null, sameAsPermanent: true, expectedUpdatedAt: null,
    });
    const loaded = await profileService.get(actor, personId);
    expect(loaded.contact).toMatchObject({ mobileNo: "+91 98470 12345", email: "asha@example.com", phone: "0474 255 0000", updatedAt: saved.updatedAt });
    expect(loaded.contact.permanent).toMatchObject({ line1: "12 Lake View", line2: null, pincode: "682001" });
    expect(loaded.contact.present).toEqual(loaded.contact.permanent);
    const [rows] = await db.query("SELECT old_values, new_values FROM audit_events WHERE entity_type = 'persons' AND entity_id = ? AND summary LIKE 'Profile contact%'", [personId]);
    expect(rows).toHaveLength(1);
    const text = JSON.stringify(rows[0]);
    for (const secret of ["98470", "asha@example.com", "0474", "Lake View", "682001"]) expect(text).not.toContain(secret);
    // the token of Contact is its own row, not the person's updated_at
    expect(await profileRepository.getSectionToken(personId, "CONTACT")).toBe(saved.updatedAt);
  });

  it("languages: the set is replaced, all-false rows are dropped, and a stale save is refused", async () => {
    const personId = await newPerson();
    const row = (code, patch = {}) => ({ code, otherName: "", canRead: true, canWrite: false, canSpeak: true, ...patch });
    const saved = await profileService.saveLanguages(actor, personId, { languages: [row("ENGLISH"), row("TAMIL", { canRead: false, canSpeak: false })], expectedUpdatedAt: null });
    expect((await profileService.get(actor, personId)).languages.languages.map((l) => l.code)).toEqual(["ENGLISH"]);
    await profileService.saveLanguages(actor, personId, { languages: [row("HINDI"), row("OTHER", { otherName: "Konkani" })], expectedUpdatedAt: saved.updatedAt });
    const after = await profileService.get(actor, personId);
    expect(after.languages.languages.map((l) => [l.code, l.otherName])).toEqual([["HINDI", null], ["OTHER", "Konkani"]]);
    await expect(profileService.saveLanguages(actor, personId, { languages: [], expectedUpdatedAt: saved.updatedAt })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await profileService.get(actor, personId)).languages.languages).toHaveLength(2);
  });

  it("verification: first save creates the row; the status is readable through get", async () => {
    const personId = await newPerson();
    const saved = await profileService.saveVerification(actor, personId, { required: true, status: "PENDING", remarks: "", secondLevelRequired: false, secondLevelStatus: "", secondLevelRemarks: "", expectedUpdatedAt: null });
    const loaded = await profileService.get(actor, personId);
    expect(loaded.verification).toMatchObject({ required: true, status: "PENDING", remarks: null, updatedAt: saved.updatedAt });
  });
});

describe("the employee screen and the Contact token", () => {
  it("touchSection and bumpSection record who moved the token (updated_by), and bumpSection always moves it forward", async () => {
    const personId = await newPerson();
    const first = await withTransaction((conn) => profileRepository.touchSection(personId, "CONTACT", null, conn, actor.id));
    expect(Number((await one("SELECT updated_by FROM person_profile_sections WHERE person_id = ? AND section = 'CONTACT'", [personId])).updated_by)).toBe(actor.id);
    await withTransaction((conn) => profileRepository.bumpSection(personId, "CONTACT", actor.id, conn));
    const bumped = await profileRepository.getSectionToken(personId, "CONTACT");
    expect(bumped).toMatch(TOKEN);
    expect(Date.parse(bumped)).toBeGreaterThan(Date.parse(first));
    // a bump on a section never saved creates its token row
    await withTransaction((conn) => profileRepository.bumpSection(personId, "LANGUAGES", actor.id, conn));
    expect(await profileRepository.getSectionToken(personId, "LANGUAGES")).toMatch(TOKEN);
  });

  it("a mobile number changed on the employee screen makes a profile Contact save from the older token a conflict (and an unchanged mobile does not)", async () => {
    const personId = await newPerson();
    const org = Number((await one("SELECT id FROM organizations WHERE code = 'TMH'")).id);
    const dept = Number((await one("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
    const desg = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org])).id);
    const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: org });
    await employeeRepository.insertAssignment({ employeeId, organizationId: org, departmentId: dept, designationId: desg, effectiveFrom: "2026-01-05", createdBy: null });
    const person = await one("SELECT full_name FROM persons WHERE id = ?", [personId]);
    const edit = (patch) => employeeService.update(actor, employeeId, {
      fullName: person.full_name, mobileNo: "", email: "", organizationId: org, departmentId: dept, designationId: desg, staffGroupId: "", joinedOn: "", effectiveFrom: "", status: "ACTIVE", leftOn: "", endReason: "", ...patch,
    });

    const contact = (patch) => ({ mobileNo: "9847011111", email: "", phone: "", permanent: null, present: null, sameAsPermanent: false, expectedUpdatedAt: null, ...patch });
    const saved = await profileService.saveContact(actor, personId, contact({}));
    const loaded = await profileService.get(actor, personId);
    expect(loaded.contact.mobileNo).toBe("9847011111");
    expect(loaded.contact.updatedAt).toBe(saved.updatedAt);

    await edit({ mobileNo: "9847022222" }); // the employee screen changes the mobile number
    const moved = await profileRepository.getSectionToken(personId, "CONTACT");
    expect(Date.parse(moved)).toBeGreaterThan(Date.parse(saved.updatedAt));
    // the profile user edits only the e-mail from the token they loaded: refused, M2 is not reverted
    await expect(profileService.saveContact(actor, personId, contact({ email: "a@example.com", expectedUpdatedAt: saved.updatedAt }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await one("SELECT mobile_no FROM persons WHERE id = ?", [personId])).mobile_no).toBe("9847022222");

    await edit({ mobileNo: "9847022222", fullName: person.full_name }); // nothing about the contact changed: the token stays
    expect(await profileRepository.getSectionToken(personId, "CONTACT")).toBe(moved);
  });
});
