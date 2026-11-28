import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
const listRepo = () => ({ list: vi.fn(async () => []) });
vi.mock("@/features/profile/repositories/relativeRepository", () => ({ relativeRepository: listRepo() }));
vi.mock("@/features/profile/repositories/qualificationRepository", () => ({ qualificationRepository: listRepo(), registrationRepository: listRepo() }));
vi.mock("@/features/profile/repositories/experienceRepository", () => ({ experienceRepository: listRepo() }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({
  getPerson: vi.fn(),
  getCurrentTerm: vi.fn(),
  getPersonIdOfEmployee: vi.fn(),
  getProfileRow: vi.fn(),
  ensureProfileRow: vi.fn(),
  updateProfilePersonal: vi.fn(),
  updateProfilePhone: vi.fn(),
  updatePersonContact: vi.fn(),
  listAddresses: vi.fn(),
  upsertAddress: vi.fn(),
  listLanguages: vi.fn(),
  deleteLanguages: vi.fn(),
  insertLanguage: vi.fn(),
  getVerification: vi.fn(),
  upsertVerification: vi.fn(),
  listSectionTokens: vi.fn(),
  getSectionToken: vi.fn(),
  touchSection: vi.fn(),
  bumpSection: vi.fn(),
  lockPerson: vi.fn(),
  getLocalityChain: vi.fn(),
}));

const repo = await import("@/features/profile/repositories/profileRepository");
const { auditService } = await import("@/services/auditService");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");
const { withTransaction } = await import("@/lib/db/transaction");
const { profileService } = await import("@/features/profile/services/profileService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const T1 = "2026-11-20T09:00:00.000Z"; // the token the page loaded with
const T2 = "2026-11-22T10:00:00.123Z"; // the token touchSection returns after a save
const MOBILE = "+91 98470 12345";
const EMAIL = "asha@example.com";

const person = (patch = {}) => ({ id: 70, campus_id: 1, full_name: "Asha Nair", mobile_no: null, email: null, ...patch });
// The person's current term: organization 3, department 30 (what the authorizationCases scopes name).
const term = (patch = {}) => ({ employee_id: 41, employee_no: 7000000001, emp_id: 17000000001, status: "ACTIVE", organization_id: 3, organization_name: "Hospital", department_id: 30, department_name: "Lab", designation_id: 5, designation_name: "Technician", term_start: "2026-01-05", term_end: null, ...patch });

const editor = makeActor({ permissions: [EDIT] });
const viewer = makeActor({ permissions: [VIEW] });

const MASTERS = {
  "blood-groups": [{ id: 2, name: "A+", parentId: null }, { id: 3, name: "B+", parentId: null }],
  religions: [{ id: 5, name: "Hindu", parentId: null }],
  nationalities: [{ id: 1, name: "Indian", parentId: null }],
  states: [{ id: 1, name: "Kerala", parentId: 1 }],
  districts: [{ id: 2, name: "Kollam", parentId: 1 }, { id: 8, name: "Madurai", parentId: 9 }],
  localities: [{ id: 3, name: "Edanad", parentId: 2 }, { id: 4, name: "Elsewhere", parentId: 8 }],
};

const personalInput = (patch = {}) => ({
  dateOfBirth: "1990-05-17", gender: "FEMALE", maritalStatus: "MARRIED", spouseOrGuardian: "Ravi Nair", bloodGroupId: 2, religionId: 5, nationalityId: 1,
  noticePeriodDays: 30, remarks: "Prefers email", expectedUpdatedAt: null, ...patch,
});
const personalRow = (patch = {}) => ({
  person_id: 70, date_of_birth: "1990-05-17", gender: "FEMALE", marital_status: "MARRIED", spouse_or_guardian: "Ravi Nair", blood_group_id: 2, religion_id: 5, nationality_id: 1,
  phone: null, notice_period_days: 30, remarks: "Prefers email", ...patch,
});

const addr = (patch = {}) => ({ line1: "12 Lake View", line2: "", pincode: "682001", stateId: 1, districtId: 2, localityId: 3, ...patch });
const addrRow = (kind, patch = {}) => ({ kind, line1: "12 Lake View", line2: null, pincode: "682001", state_id: 1, district_id: 2, locality_id: 3, ...patch });
const contactInput = (patch = {}) => ({ mobileNo: MOBILE, email: EMAIL, phone: "0474 255 0000", permanent: addr(), present: null, sameAsPermanent: false, expectedUpdatedAt: null, ...patch });

const langInput = (languages, expectedUpdatedAt = null) => ({ languages, expectedUpdatedAt });
const lang = (code, patch = {}) => ({ code, otherName: "", canRead: true, canWrite: false, canSpeak: true, ...patch });
const langRow = (code, patch = {}) => ({ language_code: code, other_name: null, can_read: 1, can_write: 0, can_speak: 1, ...patch });

const verifInput = (patch = {}) => ({ required: true, status: "PENDING", remarks: "Call the previous employer", secondLevelRequired: false, secondLevelStatus: "", secondLevelRemarks: "", expectedUpdatedAt: null, ...patch });
const verifRow = (patch = {}) => ({ required: 1, status: "PENDING", remarks: "Call the previous employer", second_level_required: 0, second_level_status: null, second_level_remarks: null, ...patch });

const setPerson = (row) => {
  repo.getPerson.mockResolvedValue(row);
  repo.lockPerson.mockResolvedValue({ id: row.id, mobile_no: row.mobile_no, email: row.email });
};

const noWrites = () => {
  expect(repo.touchSection).not.toHaveBeenCalled();
  expect(repo.ensureProfileRow).not.toHaveBeenCalled();
  expect(repo.updateProfilePersonal).not.toHaveBeenCalled();
  expect(repo.updateProfilePhone).not.toHaveBeenCalled();
  expect(repo.updatePersonContact).not.toHaveBeenCalled();
  expect(repo.upsertAddress).not.toHaveBeenCalled();
  expect(repo.deleteLanguages).not.toHaveBeenCalled();
  expect(repo.insertLanguage).not.toHaveBeenCalled();
  expect(repo.upsertVerification).not.toHaveBeenCalled();
  expect(auditService.record).not.toHaveBeenCalled();
};
const auditArg = () => auditService.record.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  setPerson(person());
  repo.getCurrentTerm.mockResolvedValue(term());
  repo.getProfileRow.mockResolvedValue(null);
  repo.listAddresses.mockResolvedValue([]);
  repo.listLanguages.mockResolvedValue([]);
  repo.getVerification.mockResolvedValue(null);
  repo.listSectionTokens.mockResolvedValue({});
  repo.getSectionToken.mockResolvedValue(null);
  // clearAllMocks keeps implementations: the deadlock tests make the writers reject, which must not leak into the next test.
  for (const writer of [repo.updateProfilePersonal, repo.upsertAddress, repo.insertLanguage, repo.upsertVerification]) writer.mockReset();
  repo.touchSection.mockResolvedValue(T2);
  hrMasterService.listActive.mockImplementation(async (_actor, key) => MASTERS[key]);
});

// ---------- get ----------

authorizationCases({
  name: "profileService.get (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => profileService.get(actor, 70),
  untouched: () => expect(repo.getProfileRow).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("profileService.get: the person id", () => {
  it("refuses an id that is not a positive whole number, before any transaction starts", async () => {
    for (const bad of ["5abc", "0", 0, -1, 2.5, "", null, undefined, Number.NaN]) {
      await expect(profileService.get(viewer, bad)).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(withTransaction).not.toHaveBeenCalled();
    expect(repo.getPerson).not.toHaveBeenCalled();
  });
});

describe("profileService.get", () => {
  it("reads everything on ONE transaction connection, the section tokens BEFORE any section data (old token + new data is only a harmless conflict)", async () => {
    await profileService.get(viewer, 70);
    expect(withTransaction).toHaveBeenCalledTimes(1);
    for (const read of [repo.getPerson, repo.getCurrentTerm, repo.listSectionTokens, repo.getProfileRow, repo.listAddresses, repo.listLanguages, repo.getVerification]) {
      expect(read).toHaveBeenCalledWith(70, TX);
    }
    const tokens = repo.listSectionTokens.mock.invocationCallOrder[0];
    for (const read of [repo.getProfileRow, repo.listAddresses, repo.listLanguages, repo.getVerification]) expect(tokens).toBeLessThan(read.mock.invocationCallOrder[0]);
  });

  it("returns empty sections with a null token for a person who has no profile rows", async () => {
    const result = await profileService.get(viewer, 70);
    expect(result.person.id).toBe(70);
    expect(result.term.employee_id).toBe(41);
    expect(result.canEdit).toBe(false);
    expect(result.personal).toEqual({ dateOfBirth: null, gender: null, maritalStatus: null, spouseOrGuardian: null, bloodGroupId: null, religionId: null, nationalityId: null, gradeId: null, isDoctor: false, doctorTypeId: null, noticePeriodDays: null, remarks: null, updatedAt: null });
    expect(result.contact).toEqual({ mobileNo: null, email: null, phone: null, secondaryPhone: null, permanent: null, present: null, updatedAt: null });
    expect(result.languages).toEqual({ languages: [], updatedAt: null });
    expect(result.verification).toEqual({ required: false, status: null, remarks: null, secondLevelRequired: false, secondLevelStatus: null, secondLevelRemarks: null, updatedAt: null });
  });

  it("maps stored rows and the token of each section", async () => {
    setPerson(person({ mobile_no: MOBILE, email: EMAIL }));
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT"), addrRow("PRESENT", { line1: "Flat 4", state_id: null, district_id: null, locality_id: null, pincode: null })]);
    repo.listLanguages.mockResolvedValue([langRow("TAMIL"), langRow("OTHER", { other_name: "Konkani", can_write: 1 }), langRow("ENGLISH")]);
    repo.getVerification.mockResolvedValue(verifRow({ status: "VERIFIED", second_level_required: 1 }));
    repo.listSectionTokens.mockResolvedValue({ PERSONAL: T1, CONTACT: T2 });
    const result = await profileService.get(makeActor({ permissions: [VIEW, EDIT] }), 70);
    expect(result.canEdit).toBe(true);
    expect(result.personal).toMatchObject({ dateOfBirth: "1990-05-17", gender: "FEMALE", bloodGroupId: 2, noticePeriodDays: 30, updatedAt: T1 });
    expect(result.contact).toMatchObject({ mobileNo: MOBILE, email: EMAIL, phone: "0474 255 0000", updatedAt: T2 });
    expect(result.contact.permanent).toEqual({ line1: "12 Lake View", line2: null, pincode: "682001", stateId: 1, districtId: 2, localityId: 3 });
    expect(result.contact.present).toMatchObject({ line1: "Flat 4", stateId: null });
    // languages come back in the fixed list order, with booleans
    expect(result.languages.languages.map((l) => l.code)).toEqual(["ENGLISH", "TAMIL", "OTHER"]);
    expect(result.languages.languages[2]).toEqual({ code: "OTHER", otherName: "Konkani", canRead: true, canWrite: true, canSpeak: true });
    expect(result.languages.updatedAt).toBeNull();
    expect(result.verification).toMatchObject({ required: true, status: "VERIFIED", secondLevelRequired: true, updatedAt: null });
  });
});

// ---------- authorization of the four saves ----------

const SAVES = [
  { name: "savePersonal", input: () => personalInput(), call: (actor) => profileService.savePersonal(actor, 70, personalInput()) },
  { name: "saveContact", input: () => contactInput(), call: (actor) => profileService.saveContact(actor, 70, contactInput()) },
  { name: "saveLanguages", input: () => langInput([lang("ENGLISH")]), call: (actor) => profileService.saveLanguages(actor, 70, langInput([lang("ENGLISH")])) },
  { name: "saveVerification", input: () => verifInput(), call: (actor) => profileService.saveVerification(actor, 70, verifInput()) },
];

for (const save of SAVES) {
  authorizationCases({
    name: `profileService.${save.name} (person 70, term in organization 3 / department 30)`,
    right: EDIT,
    call: save.call,
    untouched: noWrites,
    scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
  });

  describe(`profileService.${save.name}: view-only and bad input`, () => {
    it("refuses a user who may only VIEW, writes nothing and records no audit", async () => {
      await expect(save.call(viewer)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      noWrites();
    });

    it("refuses a person of another campus as not found", async () => {
      repo.getPerson.mockResolvedValue(person({ campus_id: 2 }));
      await expect(save.call(editor)).rejects.toMatchObject({ code: "PERSON_NOT_FOUND", status: 404 });
      noWrites();
    });

    it("checks the person through the transaction connection", async () => {
      await save.call(editor);
      expect(repo.getPerson).toHaveBeenCalledWith(70, TX);
      expect(repo.getCurrentTerm).toHaveBeenCalledWith(70, TX);
    });

    it("refuses a person id that is not a positive whole number ('5abc', 0, -3, 1.5, blank), before any transaction starts", async () => {
      for (const bad of ["5abc", "0", 0, -3, 1.5, "", null, undefined, "abc", true]) {
        await expect(profileService[save.name](editor, bad, save.input())).rejects.toMatchObject({ name: "ZodError" });
      }
      expect(withTransaction).not.toHaveBeenCalled();
      noWrites();
    });

    it("accepts the person id as a numeric string (the page passes a number, a caller may pass '70')", async () => {
      await profileService[save.name](editor, "70", save.input());
      expect(repo.getPerson).toHaveBeenCalledWith(70, TX);
    });

    it("refuses a lock token that is not an ISO time, before any transaction starts", async () => {
      const bad = { ...save.input(), expectedUpdatedAt: "yesterday" };
      await expect(profileService[save.name](editor, 70, bad)).rejects.toMatchObject({ name: "ZodError" });
      expect(withTransaction).not.toHaveBeenCalled();
      noWrites();
    });
  });
}

// ---------- the optimistic lock, shared by every section ----------

const LOCKED = [
  { name: "savePersonal", section: "PERSONAL", input: (token) => personalInput({ expectedUpdatedAt: token }) },
  { name: "saveContact", section: "CONTACT", input: (token) => contactInput({ expectedUpdatedAt: token }) },
  { name: "saveLanguages", section: "LANGUAGES", input: (token) => langInput([lang("ENGLISH")], token) },
  { name: "saveVerification", section: "VERIFICATION", input: (token) => verifInput({ expectedUpdatedAt: token }) },
];

for (const s of LOCKED) {
  describe(`profileService.${s.name}: the optimistic lock (${s.section})`, () => {
    const run = (token) => profileService[s.name](editor, 70, s.input(token));

    it("a stale token is a conflict: nothing is written and there is no audit row", async () => {
      repo.getSectionToken.mockResolvedValue(T2); // someone saved after this page loaded at T1
      await expect(run(T1)).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "This section was changed by someone else. Reload and try again." });
      expect(repo.getSectionToken).toHaveBeenCalledWith(70, s.section, TX);
      noWrites();
    });

    it("a first save (token null) is a conflict when someone already saved the section", async () => {
      repo.getSectionToken.mockResolvedValue(T1);
      await expect(run(null)).rejects.toMatchObject({ code: "CONFLICT" });
      noWrites();
    });

    it("a token for a section that has none is a conflict", async () => {
      repo.getSectionToken.mockResolvedValue(null);
      await expect(run(T1)).rejects.toMatchObject({ code: "CONFLICT" });
      noWrites();
    });

    it("a race lost inside touchSection (another transaction won) writes no data and no audit row", async () => {
      repo.touchSection.mockRejectedValue(Object.assign(new Error("This section was changed by someone else. Reload and try again."), { code: "CONFLICT", status: 409 }));
      await expect(run(null)).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
      expect(repo.touchSection).toHaveBeenCalledTimes(1);
      expect(repo.ensureProfileRow).not.toHaveBeenCalled();
      expect(repo.updateProfilePersonal).not.toHaveBeenCalled();
      expect(repo.updatePersonContact).not.toHaveBeenCalled();
      expect(repo.upsertAddress).not.toHaveBeenCalled();
      expect(repo.deleteLanguages).not.toHaveBeenCalled();
      expect(repo.insertLanguage).not.toHaveBeenCalled();
      expect(repo.upsertVerification).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it("the first save inserts the token (expected null), audits a CREATE and returns the NEW token", async () => {
      const result = await run(null);
      expect(repo.touchSection).toHaveBeenCalledWith(70, s.section, null, TX, 10);
      expect(result).toEqual({ updatedAt: T2 });
      expect(auditService.record).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CREATE", entityId: 70, actorUserId: 10, campusId: 1, ipAddress: "10.0.0.2" }), TX);
    });

    it("a later save moves the token from the loaded one, audits an UPDATE and writes the data AFTER the token check", async () => {
      repo.getSectionToken.mockResolvedValue(T1);
      const result = await run(T1);
      expect(repo.touchSection).toHaveBeenCalledWith(70, s.section, T1, TX, 10);
      expect(result).toEqual({ updatedAt: T2 });
      expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "UPDATE", entityId: 70 }), TX);
      const touched = repo.touchSection.mock.invocationCallOrder[0];
      const writers = [repo.ensureProfileRow, repo.updateProfilePersonal, repo.updatePersonContact, repo.upsertAddress, repo.deleteLanguages, repo.insertLanguage, repo.upsertVerification];
      for (const writer of writers) for (const order of writer.mock.invocationCallOrder) expect(order).toBeGreaterThan(touched);
      expect(auditService.record.mock.invocationCallOrder[0]).toBeGreaterThan(touched);
    });
  });
}

// ---------- Personal ----------

describe("profileService.savePersonal", () => {
  it("writes the profile through the transaction and audits the entity 'person_profiles'", async () => {
    await profileService.savePersonal(editor, 70, personalInput({ bloodGroupId: "2", noticePeriodDays: "30" }));
    expect(withTransaction).toHaveBeenCalledTimes(1);
    expect(repo.ensureProfileRow).toHaveBeenCalledWith(70, 10, TX);
    expect(repo.updateProfilePersonal).toHaveBeenCalledWith(70, expect.objectContaining({ dateOfBirth: "1990-05-17", gender: "FEMALE", bloodGroupId: 2, noticePeriodDays: 30, userId: 10 }), TX);
    expect(auditArg()).toMatchObject({ entityType: "person_profiles", eventType: "CREATE" });
  });

  it("audit: non-personal fields carry old and new values; date of birth, spouse and remarks are named only", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow({ spouse_or_guardian: "Old Name", remarks: "Old remark", date_of_birth: "1989-01-01" }));
    await profileService.savePersonal(editor, 70, personalInput({ gender: "MALE", noticePeriodDays: 60, expectedUpdatedAt: T1 }));
    const entry = auditArg();
    expect(entry.oldValues).toEqual({ gender: "FEMALE", noticePeriodDays: 30 });
    expect(entry.newValues).toMatchObject({ gender: "MALE", noticePeriodDays: 60 });
    expect(entry.newValues.changed).toEqual(expect.arrayContaining(["gender", "noticePeriodDays", "dateOfBirth", "spouseOrGuardian", "remarks"]));
    const text = JSON.stringify(entry);
    for (const secret of ["Old Name", "Ravi Nair", "Old remark", "Prefers email", "1989-01-01", "1990-05-17"]) expect(text).not.toContain(secret);
  });

  it("audit: blood group and religion are named only (medical / special personal data), never recorded as values", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow());
    await profileService.savePersonal(editor, 70, personalInput({ bloodGroupId: 3, religionId: null, gender: "MALE", expectedUpdatedAt: T1 }));
    const entry = auditArg();
    expect(entry.newValues.changed).toEqual(expect.arrayContaining(["bloodGroupId", "religionId", "gender"]));
    expect(entry.oldValues).toEqual({ gender: "FEMALE" });
    expect(entry.newValues).not.toHaveProperty("bloodGroupId");
    expect(entry.newValues).not.toHaveProperty("religionId");
    expect(entry.oldValues).not.toHaveProperty("bloodGroupId");
    expect(entry.oldValues).not.toHaveProperty("religionId");
  });

  it("saving what is already stored writes nothing, records no audit and returns the current token", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow());
    const result = await profileService.savePersonal(editor, 70, personalInput({ expectedUpdatedAt: T1 }));
    expect(result).toEqual({ updatedAt: T1 });
    noWrites();
  });

  it("an unchanged form on a stale token is still a conflict", async () => {
    repo.getSectionToken.mockResolvedValue(T2);
    repo.getProfileRow.mockResolvedValue(personalRow());
    await expect(profileService.savePersonal(editor, 70, personalInput({ expectedUpdatedAt: T1 }))).rejects.toMatchObject({ code: "CONFLICT" });
    noWrites();
  });

  it("refuses a master id that is not an active row of the campus (inactive or other campus)", async () => {
    for (const patch of [{ bloodGroupId: 99 }, { religionId: 99 }, { nationalityId: 99 }]) {
      vi.clearAllMocks();
      hrMasterService.listActive.mockImplementation(async (_actor, key) => MASTERS[key]);
      repo.getPerson.mockResolvedValue(person());
      repo.getCurrentTerm.mockResolvedValue(term());
      repo.getProfileRow.mockResolvedValue(null);
      repo.getSectionToken.mockResolvedValue(null);
      await expect(profileService.savePersonal(editor, 70, personalInput(patch))).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
      noWrites();
    }
  });

  it("a blood group deactivated since is saved unchanged, and does not need the master list", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow({ blood_group_id: 9, gender: "MALE" })); // 9 is not in the active list
    const result = await profileService.savePersonal(editor, 70, personalInput({ bloodGroupId: 9, expectedUpdatedAt: T1 }));
    expect(result).toEqual({ updatedAt: T2 });
    expect(repo.updateProfilePersonal).toHaveBeenCalledWith(70, expect.objectContaining({ bloodGroupId: 9 }), TX);
    expect(hrMasterService.listActive).not.toHaveBeenCalledWith(expect.anything(), "blood-groups");
  });

  it("choosing a DIFFERENT inactive blood group is refused, even when the stored one is inactive too", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow({ blood_group_id: 9 }));
    await expect(profileService.savePersonal(editor, 70, personalInput({ bloodGroupId: 10, expectedUpdatedAt: T1 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose an active blood group." });
    noWrites();
  });

  it("clearing a master (null) is always allowed", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getProfileRow.mockResolvedValue(personalRow({ blood_group_id: 9 }));
    await expect(profileService.savePersonal(editor, 70, personalInput({ bloodGroupId: null, expectedUpdatedAt: T1 }))).resolves.toEqual({ updatedAt: T2 });
  });
});

// ---------- createInitial (the add-employee screen) ----------

describe("profileService.createInitial", () => {
  const data = (patch = {}) => ({
    dateOfBirth: "1990-05-17", gender: "FEMALE", bloodGroupId: 2, religionId: 5, gradeId: 4, isDoctor: false, doctorTypeId: null, landline: "0474 255 0000", secondaryPhone: "9000000000",
    permanent: { line1: "12 Lake View", line2: null, pincode: null, localityId: 3 }, presentSameAsPermanent: true, present: null, ...patch,
  });
  const CHAIN = { locality_id: 3, pincode: "691001", district_id: 2, state_id: 1 };

  beforeEach(() => {
    hrMasterService.listActive.mockImplementation(async (_actor, key) => ({ ...MASTERS, grades: [{ id: 4, name: "A", parentId: null }], "doctor-types": [{ id: 6, name: "Consultant", parentId: null }] })[key]);
    repo.getProfileRow.mockResolvedValue(null);
    repo.getLocalityChain.mockResolvedValue(CHAIN);
  });

  it("writes the profile, both phones and both addresses on the caller's connection, with state and district taken from the locality", async () => {
    await profileService.createInitial(TX, editor, 70, data());
    expect(repo.ensureProfileRow).toHaveBeenCalledWith(70, 10, TX);
    expect(repo.updateProfilePersonal).toHaveBeenCalledWith(70, expect.objectContaining({ dateOfBirth: "1990-05-17", gender: "FEMALE", bloodGroupId: 2, religionId: 5, gradeId: 4, isDoctor: false, doctorTypeId: null, userId: 10 }), TX);
    expect(repo.updateProfilePhone).toHaveBeenCalledWith(70, { phone: "0474 255 0000", secondaryPhone: "9000000000", userId: 10 }, TX);
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PERMANENT", { line1: "12 Lake View", line2: null, pincode: "691001", stateId: 1, districtId: 2, localityId: 3, userId: 10 }, TX);
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PRESENT", expect.objectContaining({ stateId: 1, districtId: 2, localityId: 3 }), TX);
    expect(repo.bumpSection).toHaveBeenCalledWith(70, "PERSONAL", 10, TX);
    expect(repo.bumpSection).toHaveBeenCalledWith(70, "CONTACT", 10, TX);
  });

  it("a typed PIN code wins over the locality's", async () => {
    await profileService.createInitial(TX, editor, 70, data({ permanent: { line1: "x", line2: null, pincode: "682001", localityId: 3 } }));
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PERMANENT", expect.objectContaining({ pincode: "682001" }), TX);
  });

  it("uses the separate present address when it is not the same", async () => {
    await profileService.createInitial(TX, editor, 70, data({ presentSameAsPermanent: false, present: { line1: "Flat 4", line2: null, pincode: null, localityId: 3 } }));
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PRESENT", expect.objectContaining({ line1: "Flat 4" }), TX);
  });

  it("keeps what a rehired person already has when a value is left blank", async () => {
    repo.getProfileRow.mockResolvedValue(personalRow({ gender: "MALE", blood_group_id: 3, phone: "0471 111111", secondary_phone: "8000000000" }));
    await profileService.createInitial(TX, editor, 70, data({ gender: null, bloodGroupId: null, landline: null, secondaryPhone: null }));
    expect(repo.updateProfilePersonal).toHaveBeenCalledWith(70, expect.objectContaining({ gender: "MALE", bloodGroupId: 3 }), TX);
    expect(repo.updateProfilePhone).toHaveBeenCalledWith(70, expect.objectContaining({ phone: "0471 111111", secondaryPhone: "8000000000" }), TX);
  });

  it("refuses an inactive master value, a locality that is not an active one of the campus, and writes nothing", async () => {
    await expect(profileService.createInitial(TX, editor, 70, data({ gradeId: 99 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.getLocalityChain.mockResolvedValue(null);
    await expect(profileService.createInitial(TX, editor, 70, data())).rejects.toMatchObject({ message: "Choose an active locality." });
    expect(repo.upsertAddress).not.toHaveBeenCalled();
  });

  it("a doctor needs an active doctor type, and a non-doctor never stores one", async () => {
    await expect(profileService.createInitial(TX, editor, 70, data({ isDoctor: true, doctorTypeId: 99 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await profileService.createInitial(TX, editor, 70, data({ isDoctor: true, doctorTypeId: 6 }));
    expect(repo.updateProfilePersonal).toHaveBeenLastCalledWith(70, expect.objectContaining({ isDoctor: true, doctorTypeId: 6 }), TX);
  });

  it("audits field names only, never the personal values", async () => {
    await profileService.createInitial(TX, editor, 70, data());
    const text = JSON.stringify(auditService.record.mock.calls.at(-1)[0]);
    for (const secret of ["1990-05-17", "12 Lake View", "0474", "9000000000", "691001"]) expect(text).not.toContain(secret);
  });
});

// ---------- Contact ----------

describe("profileService.saveContact", () => {
  it("writes mobile and e-mail to the person, the phone to the profile and the permanent address, and audits against 'persons' (the person's own id)", async () => {
    const result = await profileService.saveContact(editor, 70, contactInput());
    expect(result).toEqual({ updatedAt: T2 });
    expect(repo.touchSection).toHaveBeenCalledWith(70, "CONTACT", null, TX, 10);
    expect(repo.updatePersonContact).toHaveBeenCalledWith(70, { mobileNo: MOBILE, email: EMAIL, userId: 10 }, TX);
    expect(repo.ensureProfileRow).toHaveBeenCalledWith(70, 10, TX);
    expect(repo.updateProfilePhone).toHaveBeenCalledWith(70, { phone: "0474 255 0000", secondaryPhone: null, userId: 10 }, TX);
    expect(repo.upsertAddress).toHaveBeenCalledTimes(1);
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PERMANENT", { line1: "12 Lake View", line2: null, pincode: "682001", stateId: 1, districtId: 2, localityId: 3, userId: 10 }, TX);
    expect(auditArg()).toMatchObject({ entityType: "persons", eventType: "CREATE", entityId: 70, summary: expect.stringContaining("contact") });
  });

  it("audit names the changed fields only: no mobile, e-mail, phone, address line or pincode value", async () => {
    await profileService.saveContact(editor, 70, contactInput());
    const entry = auditArg();
    expect(entry.newValues.changed).toEqual(expect.arrayContaining(["mobileNo", "email", "phone", "permanent.line1", "permanent.pincode"]));
    const text = JSON.stringify(entry);
    for (const secret of [MOBILE, "98470", EMAIL, "asha", "0474", "Lake View", "682001"]) expect(text).not.toContain(secret);
  });

  it("only the changed parts are written: an unchanged mobile / e-mail / phone / address is left alone", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: MOBILE, email: EMAIL }));
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT")]);
    await profileService.saveContact(editor, 70, contactInput({ email: "new@example.com", expectedUpdatedAt: T1 }));
    expect(repo.updatePersonContact).toHaveBeenCalledWith(70, { mobileNo: MOBILE, email: "new@example.com", userId: 10 }, TX);
    expect(repo.updateProfilePhone).not.toHaveBeenCalled();
    expect(repo.upsertAddress).not.toHaveBeenCalled();
    expect(auditArg().newValues.changed).toEqual(["email"]);
  });

  it("saving what is stored writes nothing, no audit, and returns the current token", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: MOBILE, email: EMAIL }));
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT")]);
    await expect(profileService.saveContact(editor, 70, contactInput({ expectedUpdatedAt: T1 }))).resolves.toEqual({ updatedAt: T1 });
    noWrites();
  });

  it("sameAsPermanent copies the permanent address to the present kind", async () => {
    await profileService.saveContact(editor, 70, contactInput({ sameAsPermanent: true, present: addr({ line1: "ignored" }) }));
    const kinds = repo.upsertAddress.mock.calls.map((call) => call[1]);
    expect(kinds).toEqual(["PERMANENT", "PRESENT"]);
    const [permanent, present] = repo.upsertAddress.mock.calls.map((call) => call[2]);
    expect(present).toEqual(permanent);
    expect(present.line1).toBe("12 Lake View");
  });

  it("sameAsPermanent uses the STORED permanent address when none is sent", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: MOBILE, email: EMAIL }));
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT")]);
    await profileService.saveContact(editor, 70, contactInput({ permanent: null, sameAsPermanent: true, expectedUpdatedAt: T1 }));
    expect(repo.upsertAddress).toHaveBeenCalledTimes(1);
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PRESENT", expect.objectContaining({ line1: "12 Lake View", localityId: 3 }), TX);
  });

  it("sameAsPermanent with no permanent address anywhere is refused", async () => {
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: null, sameAsPermanent: true }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Enter the permanent address first." });
    noWrites();
  });

  it("a missing (null) address leaves the stored one unchanged: no write, never a delete", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: null, email: null }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT"), addrRow("PRESENT", { line1: "Flat 4" })]);
    await profileService.saveContact(editor, 70, contactInput({ phone: "", permanent: null, present: null, expectedUpdatedAt: T1 }));
    expect(repo.upsertAddress).not.toHaveBeenCalled();
    expect(repo.updatePersonContact).toHaveBeenCalledTimes(1);
  });

  it("an empty string clears an optional address field (stored as NULL)", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: MOBILE, email: EMAIL }));
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT", { line2: "Near the temple" })]);
    await profileService.saveContact(editor, 70, contactInput({ permanent: addr({ line2: "" }), expectedUpdatedAt: T1 }));
    expect(repo.upsertAddress).toHaveBeenCalledWith(70, "PERMANENT", expect.objectContaining({ line2: null }), TX);
    expect(auditArg().newValues.changed).toEqual(["permanent.line2"]);
  });

  it("a district must belong to the chosen state, a locality to the chosen district", async () => {
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ districtId: 8, localityId: 4 }) }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose a district of the chosen state." });
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ localityId: 4 }) }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose a locality of the chosen district." });
    noWrites();
  });

  it("refuses a state, district or locality that is not active, and a district without a state", async () => {
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ stateId: 99 }) }))).rejects.toMatchObject({ message: "Choose an active state." });
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ districtId: 99 }) }))).rejects.toMatchObject({ message: "Choose an active district." });
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ localityId: 99 }) }))).rejects.toMatchObject({ message: "Choose an active locality." });
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ stateId: null }) }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    noWrites();
  });

  it("a locality deactivated since stays saved with the unchanged address; a different inactive one is refused", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    setPerson(person({ mobile_no: null, email: null }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT", { locality_id: 77 })]); // 77 is not in the active list
    await profileService.saveContact(editor, 70, contactInput({ permanent: addr({ localityId: 77 }), expectedUpdatedAt: T1 }));
    expect(repo.updatePersonContact).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    hrMasterService.listActive.mockImplementation(async (_actor, key) => MASTERS[key]);
    repo.getPerson.mockResolvedValue(person());
    repo.getCurrentTerm.mockResolvedValue(term());
    repo.getProfileRow.mockResolvedValue(null);
    repo.getSectionToken.mockResolvedValue(T1);
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT", { locality_id: 77 })]);
    await expect(profileService.saveContact(editor, 70, contactInput({ permanent: addr({ localityId: 78 }), expectedUpdatedAt: T1 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose an active locality." });
    noWrites();
  });

  it("the token of the section is CONTACT, never the person's own timestamp", async () => {
    await profileService.saveContact(editor, 70, contactInput());
    expect(repo.getSectionToken).toHaveBeenCalledWith(70, "CONTACT", TX);
    expect(repo.touchSection).toHaveBeenCalledWith(70, "CONTACT", null, TX, 10);
  });
});

describe("profileService.saveContact: locking and deadlocks", () => {
  it("order: access check, then the person lock, then the token, then the writes and the audit", async () => {
    await profileService.saveContact(editor, 70, contactInput());
    expect(repo.lockPerson).toHaveBeenCalledWith(70, TX);
    const order = (fn) => fn.mock.invocationCallOrder[0];
    expect(order(repo.getCurrentTerm)).toBeLessThan(order(repo.lockPerson));
    expect(order(repo.lockPerson)).toBeLessThan(order(repo.getSectionToken));
    expect(order(repo.lockPerson)).toBeLessThan(order(repo.touchSection));
    expect(order(repo.touchSection)).toBeLessThan(order(repo.updatePersonContact));
    expect(order(repo.touchSection)).toBeLessThan(order(auditService.record));
  });

  it("diffs against the mobile number and e-mail read AFTER the lock (the committed values), not the ones read by the access check", async () => {
    repo.getPerson.mockResolvedValue(person({ mobile_no: "1111111111", email: null })); // the older snapshot
    repo.lockPerson.mockResolvedValue({ id: 70, mobile_no: MOBILE, email: EMAIL }); // what an employee-screen save just committed
    repo.getProfileRow.mockResolvedValue(personalRow({ phone: "0474 255 0000" }));
    repo.listAddresses.mockResolvedValue([addrRow("PERMANENT")]);
    repo.getSectionToken.mockResolvedValue(T1);
    await expect(profileService.saveContact(editor, 70, contactInput({ expectedUpdatedAt: T1 }))).resolves.toEqual({ updatedAt: T1 });
    noWrites();
  });

  it("a caller who may not edit the person never reaches the lock (forbidden, out of scope, wrong campus, unknown person)", async () => {
    const outside = makeActor({ permissions: [], scoped: { [EDIT]: { organizationIds: [9] } } });
    for (const who of [viewer, outside]) await expect(profileService.saveContact(who, 70, contactInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
    repo.getPerson.mockResolvedValue(person({ campus_id: 2 }));
    await expect(profileService.saveContact(editor, 70, contactInput())).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    repo.getPerson.mockResolvedValue(null);
    await expect(profileService.saveContact(editor, 999, contactInput())).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    expect(repo.lockPerson).not.toHaveBeenCalled();
  });
});

describe("a deadlock or lock timeout on any save is the same conflict as a stale token", () => {
  const cases = [
    ["savePersonal", () => personalInput(), "updateProfilePersonal"],
    ["saveContact", () => contactInput(), "upsertAddress"],
    ["saveLanguages", () => langInput([lang("ENGLISH")]), "insertLanguage"],
    ["saveVerification", () => verifInput(), "upsertVerification"],
  ];
  for (const [name, input, writer] of cases) {
    for (const code of ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"]) {
      it(`${name}: ${code} -> CONFLICT 409`, async () => {
        repo[writer].mockRejectedValue(Object.assign(new Error("lock"), { code }));
        repo.touchSection.mockRejectedValue(Object.assign(new Error("lock"), { code }));
        await expect(profileService[name](editor, 70, input())).rejects.toMatchObject({ code: "CONFLICT", status: 409, message: "This section was changed by someone else. Reload and try again." });
      });
    }
  }

  it("any other database error is not turned into a conflict", async () => {
    repo.touchSection.mockRejectedValue(Object.assign(new Error("boom"), { code: "ER_DATA_TOO_LONG" }));
    await expect(profileService.savePersonal(editor, 70, personalInput())).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
  });
});

describe("profileService.bumpContactToken", () => {
  it("moves the CONTACT token on the given connection, recording the actor", async () => {
    await profileService.bumpContactToken(TX, 70, editor);
    expect(repo.bumpSection).toHaveBeenCalledWith(70, "CONTACT", 10, TX);
  });
});

// ---------- Languages ----------

describe("profileService.saveLanguages", () => {
  it("replaces the set: deletes the person's rows, then inserts the submitted ones, and audits against 'persons' (the person's own id)", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.listLanguages.mockResolvedValue([langRow("HINDI")]);
    const result = await profileService.saveLanguages(editor, 70, langInput([lang("ENGLISH"), lang("MALAYALAM", { canWrite: true })], T1));
    expect(result).toEqual({ updatedAt: T2 });
    expect(repo.deleteLanguages).toHaveBeenCalledWith(70, TX);
    expect(repo.insertLanguage).toHaveBeenCalledTimes(2);
    expect(repo.deleteLanguages.mock.invocationCallOrder[0]).toBeLessThan(repo.insertLanguage.mock.invocationCallOrder[0]);
    // inserted in the fixed list order
    expect(repo.insertLanguage.mock.calls.map((call) => call[1].code)).toEqual(["MALAYALAM", "ENGLISH"]);
    expect(repo.insertLanguage).toHaveBeenCalledWith(70, { code: "MALAYALAM", otherName: null, canRead: true, canWrite: true, canSpeak: true, userId: 10 }, TX);
    const entry = auditArg();
    expect(entry).toMatchObject({ entityType: "persons", entityId: 70, eventType: "UPDATE", summary: expect.stringContaining("languages") });
    expect(entry.oldValues.languages).toEqual([{ code: "HINDI", otherName: null, canRead: true, canWrite: false, canSpeak: true }]);
    expect(entry.newValues.changed).toEqual(["MALAYALAM", "HINDI", "ENGLISH"]);
  });

  it("a language with all three flags false is dropped", async () => {
    await profileService.saveLanguages(editor, 70, langInput([lang("ENGLISH"), lang("TAMIL", { canRead: false, canWrite: false, canSpeak: false })]));
    expect(repo.insertLanguage).toHaveBeenCalledTimes(1);
    expect(repo.insertLanguage.mock.calls[0][1].code).toBe("ENGLISH");
  });

  it("OTHER keeps its name; the name of any other language is not stored", async () => {
    await profileService.saveLanguages(editor, 70, langInput([lang("OTHER", { otherName: " Konkani " }), lang("ENGLISH", { otherName: "ignored" })]));
    const rows = Object.fromEntries(repo.insertLanguage.mock.calls.map((call) => [call[1].code, call[1].otherName]));
    expect(rows).toEqual({ ENGLISH: null, OTHER: "Konkani" });
  });

  it("an empty list removes every stored language and inserts none", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.listLanguages.mockResolvedValue([langRow("HINDI"), langRow("TAMIL")]);
    await profileService.saveLanguages(editor, 70, langInput([], T1));
    expect(repo.deleteLanguages).toHaveBeenCalledWith(70, TX);
    expect(repo.insertLanguage).not.toHaveBeenCalled();
  });

  it("the same set as stored (extra all-false rows ignored) writes nothing and records no audit", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.listLanguages.mockResolvedValue([langRow("ENGLISH")]);
    const result = await profileService.saveLanguages(editor, 70, langInput([lang("ENGLISH"), lang("ARABIC", { canRead: false, canSpeak: false })], T1));
    expect(result).toEqual({ updatedAt: T1 });
    noWrites();
  });

  it("the same language twice is refused before any transaction", async () => {
    await expect(profileService.saveLanguages(editor, 70, langInput([lang("ENGLISH"), lang("ENGLISH")]))).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it("OTHER without a name is refused before any transaction", async () => {
    await expect(profileService.saveLanguages(editor, 70, langInput([lang("OTHER", { otherName: "" })]))).rejects.toMatchObject({ name: "ZodError" });
    expect(withTransaction).not.toHaveBeenCalled();
  });
});

// ---------- Verification ----------

describe("profileService.saveVerification", () => {
  it("upserts the verification row and audits 'person_verifications' with status values but only the NAME of a remark", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getVerification.mockResolvedValue(verifRow({ remarks: "Old remark" }));
    const result = await profileService.saveVerification(editor, 70, verifInput({ status: "VERIFIED", expectedUpdatedAt: T1 }));
    expect(result).toEqual({ updatedAt: T2 });
    expect(repo.upsertVerification).toHaveBeenCalledWith(70, expect.objectContaining({ required: true, status: "VERIFIED", secondLevelRequired: false, secondLevelStatus: null, userId: 10 }), TX);
    const entry = auditArg();
    expect(entry).toMatchObject({ entityType: "person_verifications", eventType: "UPDATE" });
    expect(entry.oldValues).toEqual({ status: "PENDING" });
    expect(entry.newValues).toMatchObject({ status: "VERIFIED" });
    expect(entry.newValues.changed).toEqual(["status", "remarks"]);
    const text = JSON.stringify(entry);
    expect(text).not.toContain("Old remark");
    expect(text).not.toContain("Call the previous employer");
  });

  it("saving what is stored writes nothing and records no audit", async () => {
    repo.getSectionToken.mockResolvedValue(T1);
    repo.getVerification.mockResolvedValue(verifRow());
    await expect(profileService.saveVerification(editor, 70, verifInput({ expectedUpdatedAt: T1 }))).resolves.toEqual({ updatedAt: T1 });
    noWrites();
  });
});

describe("profileService.get: the repeating-row lists", () => {
  it("returns relatives, qualifications, registrations and experience, removed entries included, read on the same connection", async () => {
    const { relativeRepository } = await import("@/features/profile/repositories/relativeRepository");
    const { qualificationRepository, registrationRepository } = await import("@/features/profile/repositories/qualificationRepository");
    const { experienceRepository } = await import("@/features/profile/repositories/experienceRepository");
    relativeRepository.list.mockResolvedValueOnce([{ id: 1, isActive: true }, { id: 2, isActive: false }]);
    const result = await profileService.get(viewer, 70);
    expect(result.relatives).toEqual([{ id: 1, isActive: true }, { id: 2, isActive: false }]);
    expect(result.qualifications).toEqual([]);
    expect(result.registrations).toEqual([]);
    expect(result.experience).toEqual([]);
    for (const list of [relativeRepository, qualificationRepository, registrationRepository, experienceRepository]) {
      expect(list.list).toHaveBeenCalledWith(70, { includeInactive: true }, TX);
    }
  });
});
