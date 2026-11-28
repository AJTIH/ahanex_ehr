import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/hr-master/services/hrMasterService", () => ({ hrMasterService: { listActive: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({ getPerson: vi.fn(), getCurrentTerm: vi.fn(), lockPerson: vi.fn() }));
const fakeRepo = () => ({ list: vi.fn(), getForUpdate: vi.fn(), countActive: vi.fn(), insert: vi.fn(), update: vi.fn(), setActive: vi.fn() });
vi.mock("@/features/profile/repositories/qualificationRepository", () => ({ qualificationRepository: fakeRepo(), registrationRepository: fakeRepo() }));

const { auditService } = await import("@/services/auditService");
const { hrMasterService } = await import("@/features/hr-master/services/hrMasterService");
const profileRepo = await import("@/features/profile/repositories/profileRepository");
const { qualificationRepository: qRepo, registrationRepository: rRepo } = await import("@/features/profile/repositories/qualificationRepository");
const { qualificationService } = await import("@/features/profile/services/qualificationService");

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const T1 = "2026-11-20T09:00:00.000Z";
const T2 = "2026-11-22T10:00:00.123Z";
const editor = makeActor({ permissions: [EDIT] });

const MASTERS = {
  "education-levels": [{ id: 1, name: "Graduation", parentId: null }, { id: 2, name: "Masters", parentId: null }],
  courses: [{ id: 10, name: "BSc Nursing", parentId: 1 }, { id: 20, name: "MD", parentId: 2 }],
  specializations: [{ id: 30, name: "Cardiology", parentId: null }],
  boards: [{ id: 40, name: "CBSE", parentId: null }],
  universities: [{ id: 50, name: "KUHS", parentId: null }],
  "registration-councils": [{ id: 60, name: "Kerala Nursing Council", parentId: null }],
};

const qInput = (patch = {}) => ({ educationLevelId: 1, courseId: 10, specializationId: "", boardId: "", universityId: 50, year: 2015, markOrGrade: "78%", passFail: "PASS", ...patch });
const qStored = (patch = {}) => ({
  id: 9, personId: 70, isActive: true, updatedAt: T1, educationLevelId: 1, courseId: 10, specializationId: null, boardId: null, universityId: 50, year: 2015, markOrGrade: "78%", passFail: "PASS", ...patch,
});
const rInput = (patch = {}) => ({ registrationCouncilId: 60, registrationNo: "KNC-123", validUntil: "2030-01-01", renewalChallanNo: "", renewalValidUntil: "", ...patch });
const rStored = (patch = {}) => ({ id: 4, personId: 70, isActive: true, updatedAt: T1, registrationCouncilId: 60, registrationNo: "KNC-123", validUntil: "2030-01-01", renewalChallanNo: null, renewalValidUntil: null, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  for (const repo of [qRepo, rRepo]) {
    for (const fn of Object.values(repo)) fn.mockReset();
    repo.list.mockResolvedValue([]);
    repo.countActive.mockResolvedValue(0);
    repo.insert.mockResolvedValue({ id: 9, updatedAt: T2 });
    repo.update.mockResolvedValue(T2);
    repo.setActive.mockResolvedValue(T2);
  }
  qRepo.getForUpdate.mockResolvedValue(qStored());
  rRepo.getForUpdate.mockResolvedValue(rStored());
  profileRepo.getPerson.mockResolvedValue({ id: 70, campus_id: 1, full_name: "Asha Nair" });
  profileRepo.getCurrentTerm.mockResolvedValue({ employee_id: 41, organization_id: 3, department_id: 30 });
  profileRepo.lockPerson.mockResolvedValue({ id: 70 });
  hrMasterService.listActive.mockImplementation(async (_actor, key) => MASTERS[key]);
});

const auditArg = () => auditService.record.mock.calls[0][0];

authorizationCases({
  name: "qualificationService.listQualifications",
  right: VIEW,
  call: (actor) => qualificationService.listQualifications(actor, 70),
  untouched: () => expect(qRepo.list).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "qualificationService.addQualification",
  right: EDIT,
  call: (actor) => qualificationService.addQualification(actor, 70, qInput()),
  untouched: () => expect(qRepo.insert).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "qualificationService.listRegistrations",
  right: VIEW,
  call: (actor) => qualificationService.listRegistrations(actor, 70),
  untouched: () => expect(rRepo.list).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});
authorizationCases({
  name: "qualificationService.addRegistration",
  right: EDIT,
  call: (actor) => qualificationService.addRegistration(actor, 70, rInput()),
  untouched: () => expect(rRepo.insert).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

describe("qualifications", () => {
  it("adds a qualification: ids as numbers, blank optionals as null, audit has the row id and field names", async () => {
    expect(await qualificationService.addQualification(editor, 70, qInput())).toEqual({ id: 9, updatedAt: T2 });
    expect(qRepo.insert).toHaveBeenCalledWith(70, expect.objectContaining({ educationLevelId: 1, courseId: 10, specializationId: null, boardId: null, universityId: 50 }), 10, TX, {});
    expect(auditArg()).toMatchObject({ entityType: "person_qualifications", entityId: 9, eventType: "CREATE" });
    expect(auditArg().newValues.changed).toEqual(expect.arrayContaining(["educationLevelId", "courseId", "year"]));
    expect(JSON.stringify(auditArg())).not.toContain("78%");
  });

  it("refuses a course that belongs to a different education level (the level -> course chain)", async () => {
    await expect(qualificationService.addQualification(editor, 70, qInput({ educationLevelId: 2, courseId: 10 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose a course of the chosen education level." });
    expect(qRepo.insert).not.toHaveBeenCalled();
  });

  it("the specialization list is flat: any active specialization goes with any course", async () => {
    await qualificationService.addQualification(editor, 70, qInput({ educationLevelId: 2, courseId: 20, specializationId: 30 }));
    expect(qRepo.insert).toHaveBeenCalledWith(70, expect.objectContaining({ specializationId: 30 }), 10, TX, {});
  });

  it("refuses a new choice that is not an active master row", async () => {
    await expect(qualificationService.addQualification(editor, 70, qInput({ boardId: 999 }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Choose an active board." });
    await expect(qualificationService.addQualification(editor, 70, qInput({ universityId: 999 }))).rejects.toMatchObject({ message: "Choose an active university." });
    expect(qRepo.insert).not.toHaveBeenCalled();
  });

  it("a stored value deactivated since still saves unchanged, while a different inactive one is refused", async () => {
    hrMasterService.listActive.mockImplementation(async (_actor, key) => (key === "universities" ? [] : MASTERS[key])); // university 50 is no longer active
    await expect(qualificationService.updateQualification(editor, 70, 9, { ...qInput({ markOrGrade: "80%" }), expectedUpdatedAt: T1 })).resolves.toEqual({ id: 9, updatedAt: T2 });
    expect(qRepo.update).toHaveBeenCalledTimes(1);
    qRepo.update.mockClear();
    await expect(qualificationService.updateQualification(editor, 70, 9, { ...qInput({ universityId: 51 }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ message: "Choose an active university." });
    expect(qRepo.update).not.toHaveBeenCalled();
  });

  it("a stale save, a forged id and an unchanged save", async () => {
    qRepo.getForUpdate.mockResolvedValue(qStored({ updatedAt: T2 }));
    await expect(qualificationService.updateQualification(editor, 70, 9, { ...qInput({ year: 2016 }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT" });
    qRepo.getForUpdate.mockResolvedValue(null);
    await expect(qualificationService.updateQualification(editor, 70, 4444, { ...qInput({ year: 2016 }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    qRepo.getForUpdate.mockResolvedValue(qStored());
    expect(await qualificationService.updateQualification(editor, 70, 9, { ...qInput(), expectedUpdatedAt: T1 })).toEqual({ id: 9, updatedAt: T1 });
    expect(qRepo.update).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("removing uses the row token; the 101st active row is refused", async () => {
    await qualificationService.deactivateQualification(editor, 70, 9, { expectedUpdatedAt: T1 });
    expect(qRepo.setActive).toHaveBeenCalledWith(70, 9, false, T1, 10, TX);
    qRepo.countActive.mockResolvedValue(100);
    await expect(qualificationService.addQualification(editor, 70, qInput())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("registrations", () => {
  it("adds a registration; the audit row names the changed fields and never the number", async () => {
    await qualificationService.addRegistration(editor, 70, rInput());
    expect(rRepo.insert).toHaveBeenCalledWith(70, expect.objectContaining({ registrationCouncilId: 60, registrationNo: "KNC-123", validUntil: "2030-01-01" }), 10, TX, {});
    expect(auditArg()).toMatchObject({ entityType: "person_registrations", entityId: 9 });
    expect(JSON.stringify(auditArg())).not.toContain("KNC-123");
  });

  it("a duplicate (same council and number on one person) is a conflict", async () => {
    rRepo.insert.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(qualificationService.addRegistration(editor, 70, rInput())).rejects.toMatchObject({ code: "CONFLICT", message: "This registration is already listed for this person." });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a council that is not active, but keeps a stored inactive one", async () => {
    await expect(qualificationService.addRegistration(editor, 70, rInput({ registrationCouncilId: 999 }))).rejects.toMatchObject({ message: "Choose an active registration council." });
    hrMasterService.listActive.mockImplementation(async (_actor, key) => (key === "registration-councils" ? [] : MASTERS[key]));
    await expect(qualificationService.updateRegistration(editor, 70, 4, { ...rInput({ validUntil: "2031-01-01" }), expectedUpdatedAt: T1 })).resolves.toEqual({ id: 4, updatedAt: T2 });
  });

  it("a forged registration id of another person is not found; a stale token is a conflict", async () => {
    rRepo.getForUpdate.mockResolvedValue(null);
    await expect(qualificationService.updateRegistration(editor, 70, 4444, { ...rInput({ validUntil: "2031-01-01" }), expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    rRepo.getForUpdate.mockResolvedValue(rStored({ updatedAt: T2 }));
    await expect(qualificationService.deactivateRegistration(editor, 70, 4, { expectedUpdatedAt: T1 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(rRepo.update).not.toHaveBeenCalled();
    expect(rRepo.setActive).not.toHaveBeenCalled();
  });
});
