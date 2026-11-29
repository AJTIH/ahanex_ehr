import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/doctor/repositories/doctorRepository", () => ({ getDoctor: vi.fn(), listDoctors: vi.fn() }));
vi.mock("@/features/consultation-setting/repositories/settingRepository", () => ({
  listSessions: vi.fn(),
  getSession: vi.fn(),
  findSessionByName: vi.fn(),
  insertSession: vi.fn(),
  updateSession: vi.fn(),
  listSchedules: vi.fn(),
  upsertSchedule: vi.fn(),
  deactivateSchedule: vi.fn(),
  listDoctorsWithSchedule: vi.fn(),
  getSettings: vi.fn(),
  upsertSettings: vi.fn(),
}));

const doctors = await import("@/features/doctor/repositories/doctorRepository");
const repo = await import("@/features/consultation-setting/repositories/settingRepository");
const { auditService } = await import("@/services/auditService");
const { settingService } = await import("@/features/consultation-setting/services/settingService");

const admin = makeActor({ permissions: ["CLINIC.CONSULT.ACCESS", "CLINIC.CONSULT.VIEW", "CLINIC.CONSULT.EDIT"] });
const session = (id, patch = {}) => ({ id, campusId: 1, code: id === 1 ? "MORNING" : "EVENING", name: id === 1 ? "Morning" : "Evening", startTime: id === 1 ? "09:00:00" : "17:00:00", endTime: id === 1 ? "13:00:00" : "20:00:00", isActive: true, ...patch });
const row = (patch = {}) => ({ id: 50, doctorId: 4, weekday: 1, sessionId: 1, mode: "TOKEN", maxTokens: 30, slotMinutes: null, isActive: true, ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, fullName: "Dr. A. Kumar", isActive: true });
  doctors.listDoctors.mockResolvedValue([{ id: 4, fullName: "Dr. A. Kumar" }, { id: 5, fullName: "Dr. B. Rao" }]);
  repo.listSessions.mockResolvedValue([session(1), session(2)]);
  repo.getSession.mockResolvedValue(session(1));
  repo.findSessionByName.mockResolvedValue(null);
  repo.insertSession.mockResolvedValue(3);
  repo.listSchedules.mockResolvedValue([]);
  repo.getSettings.mockResolvedValue({ freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false });
  repo.listDoctorsWithSchedule.mockResolvedValue([4]);
});

authorizationCases({ name: "settingService.listSessions", right: "CLINIC.CONSULT.VIEW", call: (a) => settingService.listSessions(a), untouched: () => expect(repo.listSessions).not.toHaveBeenCalled() });
authorizationCases({ name: "settingService.addSession", right: "CLINIC.CONSULT.EDIT", call: (a) => settingService.addSession(a, { name: "Night", startTime: "21:00", endTime: "23:00" }), untouched: () => expect(repo.insertSession).not.toHaveBeenCalled() });
authorizationCases({ name: "settingService.saveSchedule", right: "CLINIC.CONSULT.EDIT", call: (a) => settingService.saveSchedule(a, { doctorId: 4, cells: [] }), untouched: () => expect(repo.upsertSchedule).not.toHaveBeenCalled() });
authorizationCases({ name: "settingService.updateSettings", right: "CLINIC.CONSULT.EDIT", call: (a) => settingService.updateSettings(a, { freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: false }), untouched: () => expect(repo.upsertSettings).not.toHaveBeenCalled() });

describe("sessions", () => {
  it("adds a session with a code made from its name and the times with seconds", async () => {
    await settingService.addSession(admin, { name: "Night", startTime: "21:00", endTime: "23:00" });
    expect(repo.insertSession).toHaveBeenCalledWith(expect.objectContaining({ code: "NIGHT", name: "Night", startTime: "21:00:00", endTime: "23:00:00", campusId: 1, createdBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULT_SESSION_ADDED" }), TX);
  });

  it("refuses a name that is already used", async () => {
    repo.findSessionByName.mockResolvedValue(9);
    await expect(settingService.addSession(admin, { name: "Morning", startTime: "09:00", endTime: "13:00" })).rejects.toMatchObject({ status: 409 });
    expect(repo.insertSession).not.toHaveBeenCalled();
  });

  it("updates the times and audits the changed field names", async () => {
    await settingService.updateSession(admin, 1, { name: "Morning", startTime: "08:30", endTime: "13:00", isActive: true });
    expect(repo.updateSession).toHaveBeenCalledWith(1, expect.objectContaining({ startTime: "08:30:00", updatedBy: admin.id }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULT_SESSION_UPDATED", newValues: { changedFields: "startTime" } }), TX);
  });

  it("writes nothing when nothing changed, and does not show a session of another campus", async () => {
    await settingService.updateSession(admin, 1, { name: "Morning", startTime: "09:00", endTime: "13:00", isActive: true });
    expect(repo.updateSession).not.toHaveBeenCalled();
    repo.getSession.mockResolvedValue(session(1, { campusId: 99 }));
    await expect(settingService.updateSession(admin, 1, { name: "Morning", startTime: "09:00", endTime: "13:00" })).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  });

  it("audits a deactivation as such", async () => {
    await settingService.updateSession(admin, 1, { name: "Morning", startTime: "09:00", endTime: "13:00", isActive: false });
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULT_SESSION_DEACTIVATED" }), TX);
  });
});

describe("doctor schedule", () => {
  const cells = (list) => ({ doctorId: 4, cells: list });

  it("shows an inactive day as Off", async () => {
    repo.listSchedules.mockResolvedValue([row(), row({ id: 51, weekday: 2, isActive: false })]);
    const result = await settingService.getSchedule(admin, 4);
    expect(result.cells).toEqual([
      { weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 },
      { weekday: 2, sessionId: 1, mode: "OFF", value: null },
    ]);
  });

  it("saves tokens and slots, and takes a day Off by keeping its row inactive", async () => {
    repo.listSchedules.mockResolvedValue([row({ id: 51, weekday: 2 })]);
    const result = await settingService.saveSchedule(admin, cells([
      { weekday: 1, sessionId: 1, mode: "TOKEN", value: 25 },
      { weekday: 2, sessionId: 1, mode: "OFF", value: null },
      { weekday: 3, sessionId: 2, mode: "SLOT", value: 15 },
    ]));
    expect(result).toEqual({ changed: 3 });
    expect(repo.upsertSchedule).toHaveBeenCalledWith(expect.objectContaining({ weekday: 1, mode: "TOKEN", maxTokens: 25, slotMinutes: null, isActive: true }), TX);
    expect(repo.upsertSchedule).toHaveBeenCalledWith(expect.objectContaining({ weekday: 3, sessionId: 2, mode: "SLOT", maxTokens: null, slotMinutes: 15 }), TX);
    expect(repo.deactivateSchedule).toHaveBeenCalledWith(51, admin.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "DOCTOR_SCHEDULE_CHANGED", newValues: { changedDays: 3 } }), TX);
  });

  it("writes nothing for a day that did not change", async () => {
    repo.listSchedules.mockResolvedValue([row()]);
    const result = await settingService.saveSchedule(admin, cells([{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 30 }, { weekday: 2, sessionId: 1, mode: "OFF", value: null }]));
    expect(result).toEqual({ changed: 0 });
    expect(repo.upsertSchedule).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a slot that does not fit the session, a repeated day, and an unknown or unused session", async () => {
    await expect(settingService.saveSchedule(admin, cells([{ weekday: 1, sessionId: 1, mode: "SLOT", value: 300 }]))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(settingService.saveSchedule(admin, cells([{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 5 }, { weekday: 1, sessionId: 1, mode: "OFF", value: null }]))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(settingService.saveSchedule(admin, cells([{ weekday: 1, sessionId: 99, mode: "TOKEN", value: 5 }]))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    repo.listSessions.mockResolvedValue([session(1, { isActive: false })]);
    await expect(settingService.saveSchedule(admin, cells([{ weekday: 1, sessionId: 1, mode: "TOKEN", value: 5 }]))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.upsertSchedule).not.toHaveBeenCalled();
  });

  it("refuses an inactive doctor and one of another campus", async () => {
    doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 1, fullName: "Dr. A", isActive: false });
    await expect(settingService.saveSchedule(admin, cells([]))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    doctors.getDoctor.mockResolvedValue({ id: 4, campusId: 99, fullName: "Dr. A", isActive: true });
    await expect(settingService.saveSchedule(admin, cells([]))).rejects.toMatchObject({ code: "DOCTOR_NOT_FOUND" });
  });

  it("lists the active doctors and marks which have a schedule", async () => {
    expect(await settingService.doctorChoices(admin)).toEqual([{ id: 4, name: "Dr. A. Kumar", hasSchedule: true }, { id: 5, name: "Dr. B. Rao", hasSchedule: false }]);
  });
});

describe("booking rules", () => {
  it("saves a change and audits the old and new values of the changed rules only", async () => {
    await settingService.updateSettings(admin, { freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: false });
    expect(repo.upsertSettings).toHaveBeenCalledWith({ campusId: 1, freeRevisitDays: 7, bookAheadDays: 0, allowOverLimit: false, userId: admin.id }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "CONSULT_SETTINGS_CHANGED", oldValues: { freeRevisitDays: 0 }, newValues: { freeRevisitDays: 7 } }), TX);
  });

  it("writes nothing when nothing changed", async () => {
    await settingService.updateSettings(admin, { freeRevisitDays: 0, bookAheadDays: 0, allowOverLimit: false });
    expect(repo.upsertSettings).not.toHaveBeenCalled();
  });

  it("refuses values out of range before touching the database", async () => {
    await expect(settingService.updateSettings(admin, { freeRevisitDays: 400, bookAheadDays: 0, allowOverLimit: false })).rejects.toMatchObject({ name: "ZodError" });
    expect(repo.getSettings).not.toHaveBeenCalled();
  });
});
