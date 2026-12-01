import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/storage/doctor-photos", () => ({ saveDoctorPhoto: vi.fn(), readDoctorPhoto: vi.fn(), removeDoctorPhoto: vi.fn() }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({
  listDoctors: vi.fn(),
  getDoctor: vi.fn(),
  findByRegistrationNo: vi.fn(),
  findByUserId: vi.fn(),
  listLinkableUsers: vi.fn(),
  insertDoctor: vi.fn(),
  updateDoctor: vi.fn(),
  setPhotoFileName: vi.fn(),
}));

vi.mock("@/features/clinic-master/repositories/clinicMasterRepository", () => ({ getRow: vi.fn(), listRows: vi.fn() }));

const repo = await import("@/features/doctor/repositories/doctorRepository");
const masters = await import("@/features/clinic-master/repositories/clinicMasterRepository");
const photos = await import("@/lib/storage/doctor-photos");
const { auditService } = await import("@/services/auditService");
const { doctorService } = await import("@/features/doctor/services/doctorService");

const ALL = ["CLINIC.DOCTOR.ACCESS", "CLINIC.DOCTOR.VIEW", "CLINIC.DOCTOR.ADD", "CLINIC.DOCTOR.EDIT"];
const admin = makeActor({ permissions: ALL });
const doctor = (patch = {}) => ({
  id: 4, campusId: 1, fullName: "Dr. A. Kumar", qualification: "MBBS, MD", speciality: null, specialityId: null, specializationId: null, registrationNo: "KMC12345", mobileNo: "9847012345",
  userId: null, userUsername: null, userDisplayName: null, photoFileName: null, isActive: true, ...patch,
});
const valid = { fullName: "  Dr.  A.  Kumar ", qualification: "MBBS", specialityId: null, specializationId: null, registrationNo: "kmc12345", mobileNo: "+91 98470 12345", userId: null };
const validUpdate = { ...valid, fullName: "Dr. A. Kumar", registrationNo: "KMC12345", mobileNo: "9847012345", qualification: "MBBS, MD", specialityId: null, isActive: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.listDoctors.mockResolvedValue([doctor()]);
  repo.getDoctor.mockResolvedValue(doctor());
  repo.findByRegistrationNo.mockResolvedValue(null);
  repo.findByUserId.mockResolvedValue(null);
  repo.listLinkableUsers.mockResolvedValue([]);
  repo.insertDoctor.mockResolvedValue(9);
  masters.getRow.mockResolvedValue({ id: 7, campus_id: 1, name: "Paediatrics", is_active: 1 });
});

authorizationCases({ name: "doctorService.list", right: "CLINIC.DOCTOR.VIEW", call: (a) => doctorService.list(a), untouched: () => expect(repo.listDoctors).not.toHaveBeenCalled() });
authorizationCases({ name: "doctorService.create", right: "CLINIC.DOCTOR.ADD", call: (a) => doctorService.create(a, valid), untouched: () => expect(repo.insertDoctor).not.toHaveBeenCalled() });
authorizationCases({ name: "doctorService.update", right: "CLINIC.DOCTOR.EDIT", call: (a) => doctorService.update(a, 4, validUpdate), untouched: () => expect(repo.updateDoctor).not.toHaveBeenCalled() });

describe("doctorService.create", () => {
  it("cleans the values, saves the doctor and audits it without names or numbers", async () => {
    expect(await doctorService.create(admin, valid)).toEqual({ id: 9 });
    expect(repo.insertDoctor).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: "Dr. A. Kumar", speciality: null, registrationNo: "KMC12345", mobileNo: "9847012345", campusId: 1, createdBy: admin.id }),
      TX,
    );
    const entry = auditService.record.mock.calls[0][0];
    expect(entry).toMatchObject({ eventType: "DOCTOR_CREATED", entityId: 9 });
    expect(JSON.stringify(entry)).not.toMatch(/Kumar|KMC|9847012345/);
  });

  it("refuses a registration number or a login that belongs to another doctor", async () => {
    repo.findByRegistrationNo.mockResolvedValue(77);
    await expect(doctorService.create(admin, valid)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("registration number") });
    repo.findByRegistrationNo.mockResolvedValue(null);
    repo.findByUserId.mockResolvedValue(77);
    await expect(doctorService.create(admin, { ...valid, userId: 12 })).rejects.toMatchObject({ status: 409, message: expect.stringContaining("login") });
    expect(repo.insertDoctor).not.toHaveBeenCalled();
  });

  it("validates the name and the mobile number first", async () => {
    await expect(doctorService.create(admin, { ...valid, fullName: "A" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(doctorService.create(admin, { ...valid, mobileNo: "123" })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.findByRegistrationNo).not.toHaveBeenCalled();
  });
});

describe("doctorService.update", () => {
  it("does not show a doctor of another campus", async () => {
    repo.getDoctor.mockResolvedValue(doctor({ campusId: 99 }));
    await expect(doctorService.update(admin, 4, validUpdate)).rejects.toMatchObject({ code: "DOCTOR_NOT_FOUND" });
  });

  it("lets a doctor keep their own registration number and login", async () => {
    repo.getDoctor.mockResolvedValue(doctor({ userId: 12 }));
    repo.findByRegistrationNo.mockResolvedValue(4);
    repo.findByUserId.mockResolvedValue(4);
    await doctorService.update(admin, 4, { ...validUpdate, qualification: "MBBS", userId: 12 });
    expect(repo.updateDoctor).toHaveBeenCalled();
  });

  it("writes nothing when nothing changed", async () => {
    await doctorService.update(admin, 4, validUpdate);
    expect(repo.updateDoctor).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("audits the names of the changed fields, and a deactivation as such", async () => {
    await doctorService.update(admin, 4, { ...validUpdate, specialityId: 7, isActive: false });
    expect(repo.updateDoctor).toHaveBeenCalledWith(4, expect.objectContaining({ speciality: "Paediatrics", specialityId: 7, isActive: false, updatedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "DOCTOR_DEACTIVATED", newValues: { changedFields: "speciality,specialityId,isActive" } }),
      TX,
    );
  });
});

describe("doctorService.linkableUsers", () => {
  it("needs the add or the edit right", async () => {
    const viewer = makeActor({ permissions: ["CLINIC.DOCTOR.VIEW"] });
    await expect(doctorService.linkableUsers(viewer)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const adder = makeActor({ permissions: ["CLINIC.DOCTOR.ADD"] });
    await expect(doctorService.linkableUsers(adder)).resolves.toEqual([]);
    expect(repo.listLinkableUsers).toHaveBeenCalledWith(0);
  });
});

describe("doctorService — photo", () => {
  const jpeg = (size = 2000) => new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(size).fill(1)])], "photo.jpg", { type: "image/jpeg" });

  authorizationCases({ name: "doctorService.setPhoto", right: "CLINIC.DOCTOR.EDIT", call: (a) => doctorService.setPhoto(a, 4, jpeg()), untouched: () => expect(photos.saveDoctorPhoto).not.toHaveBeenCalled() });

  it("stores the photo under a generated name, replaces the old file and audits it", async () => {
    repo.getDoctor.mockResolvedValue(doctor({ photoFileName: "4-0123456789abcdef.jpg" }));
    const result = await doctorService.setPhoto(admin, 4, jpeg());
    expect(result.fileName).toMatch(/^4-[a-f0-9]{16}\.jpg$/);
    expect(repo.setPhotoFileName).toHaveBeenCalledWith(4, result.fileName, admin.id, TX);
    expect(photos.removeDoctorPhoto).toHaveBeenCalledWith("4-0123456789abcdef.jpg");
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DOCTOR_PHOTO_CHANGED" }), TX);
  });

  it("decides the type from the bytes and refuses a renamed or an oversized file", async () => {
    await expect(doctorService.setPhoto(admin, 4, new File([new Uint8Array(500)], "x.jpg", { type: "image/jpeg" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(doctorService.setPhoto(admin, 4, jpeg(1024 * 1024 + 10))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(doctorService.setPhoto(admin, 4, null)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(photos.saveDoctorPhoto).not.toHaveBeenCalled();
  });

  it("deletes the stored file again when the database write fails", async () => {
    repo.setPhotoFileName.mockRejectedValueOnce(new Error("db down"));
    await expect(doctorService.setPhoto(admin, 4, jpeg())).rejects.toThrow("db down");
    expect(photos.removeDoctorPhoto).toHaveBeenCalledTimes(1);
  });

  it("removes a photo only when there is one", async () => {
    await doctorService.removePhoto(admin, 4);
    expect(repo.setPhotoFileName).not.toHaveBeenCalled();
    repo.getDoctor.mockResolvedValue(doctor({ photoFileName: "4-0123456789abcdef.jpg" }));
    await doctorService.removePhoto(admin, 4);
    expect(repo.setPhotoFileName).toHaveBeenCalledWith(4, null, admin.id, TX);
  });

  it("serves the photo to a doctor viewer or to someone who books visits, and to nobody else", async () => {
    repo.getDoctor.mockResolvedValue(doctor({ photoFileName: "4-0123456789abcdef.png" }));
    photos.readDoctorPhoto.mockResolvedValue(Buffer.from([1, 2, 3]));
    expect((await doctorService.readPhoto(makeActor({ permissions: ["CLINIC.DOCTOR.VIEW"] }), 4)).mime).toBe("image/png");
    expect((await doctorService.readPhoto(makeActor({ permissions: ["VISIT.ADD"] }), 4)).mime).toBe("image/png");
    await expect(doctorService.readPhoto(makeActor({ permissions: ["PATIENT.VIEW"] }), 4)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
