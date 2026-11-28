import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

// The payroll month lock (Task 5) is tested in src/features/payroll/test/payroll-guard-wiring.test.js; here every month is open.
vi.mock("@/features/payroll/services/payrollLockGuard", () => ({
  assertRangeOpen: vi.fn(async () => {}),
  assertCampusRangeOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployee: vi.fn(async () => {}),
  assertRosterMonthOpen: vi.fn(async () => {}),
  assertRangeOpenForEmployment: vi.fn(async () => {}),
  isMonthLockedError: (error) => Boolean(error?.payrollLocked),
  throughToday: (date) => date,
}));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(async () => null) }));
vi.mock("@/features/roster/repositories/rosterRepository", () => ({
  getDepartment: vi.fn(),
  getPeriodForUpdate: vi.fn(),
  insertPublishedBaseline: vi.fn(),
  markPublished: vi.fn(),
}));

const repo = await import("@/features/roster/repositories/rosterRepository");
const { auditService } = await import("@/services/auditService");
const { rosterService } = await import("@/features/roster/services/rosterService");

const DEPARTMENT = { id: 30, organizationId: 3, organizationName: "Hospital", name: "Billing", hasChildren: false, isActive: true };
const NOW = new Date("2027-03-10T06:00:00Z");
const head = () => makeActor({ id: 10, permissions: [], scoped: { "HR.ROSTER.PUBLISH": { departmentIds: [30] }, "HR.ROSTER.EDIT": { departmentIds: [30] } } });
const incharge = () => makeActor({ id: 11, permissions: [], scoped: { "HR.ROSTER.EDIT": { departmentIds: [30] }, "HR.ROSTER.VIEW": { departmentIds: [30] } } });
const INPUT = { departmentId: 30, month: "2027-03-01", token: "tok-1" };
const PERIOD = { id: 300, month: "2027-03-01", status: "DRAFT", token: "tok-1", entryCount: 4, publishedAt: null };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getDepartment.mockResolvedValue(DEPARTMENT);
  repo.getPeriodForUpdate.mockResolvedValue(PERIOD);
  repo.insertPublishedBaseline.mockResolvedValue(4);
  repo.markPublished.mockResolvedValue("tok-2");
});

describe("rosterService.publish", () => {
  it("lets the head publish: baseline history, status change, one audit row in the transaction", async () => {
    const result = await rosterService.publish(head(), INPUT, { now: NOW });
    expect(repo.insertPublishedBaseline).toHaveBeenCalledWith(300, expect.stringMatching(/^[0-9a-f-]{36}$/), 10, TX);
    expect(repo.markPublished).toHaveBeenCalledWith(300, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "ROSTER_PUBLISHED", newValues: { departmentId: 30, month: "2027-03-01", entries: 4 } });
    expect(auditService.record.mock.calls[0][1]).toBe(TX);
    expect(result).toEqual({ month: "2027-03-01", status: "PUBLISHED", entryCount: 4, token: "tok-2" });
  });

  it("refuses the incharge (edit right, no publish right) and writes nothing", async () => {
    await expect(rosterService.publish(incharge(), INPUT, { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.insertPublishedBaseline).not.toHaveBeenCalled();
    expect(repo.markPublished).not.toHaveBeenCalled();
  });

  it("refuses a head of another department", async () => {
    const other = makeActor({ permissions: [], scoped: { "HR.ROSTER.PUBLISH": { departmentIds: [31] } } });
    await expect(rosterService.publish(other, INPUT, { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("answers 'Nothing to publish.' for a month with no period and for an empty period", async () => {
    repo.getPeriodForUpdate.mockResolvedValue(null);
    await expect(rosterService.publish(head(), INPUT, { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Nothing to publish." });
    repo.getPeriodForUpdate.mockResolvedValue({ ...PERIOD, entryCount: 0 });
    await expect(rosterService.publish(head(), INPUT, { now: NOW })).rejects.toMatchObject({ message: "Nothing to publish." });
    expect(repo.markPublished).not.toHaveBeenCalled();
  });

  it("refuses a stale token and a month that is already published", async () => {
    await expect(rosterService.publish(head(), { ...INPUT, token: "old" }, { now: NOW })).rejects.toMatchObject({ code: "CONFLICT" });
    repo.getPeriodForUpdate.mockResolvedValue({ ...PERIOD, status: "PUBLISHED" });
    await expect(rosterService.publish(head(), INPUT, { now: NOW })).rejects.toMatchObject({ code: "CONFLICT", message: "Already published." });
    expect(repo.insertPublishedBaseline).not.toHaveBeenCalled();
  });

  it("refuses a locked month with the lock message", async () => {
    const later = new Date("2027-04-01T12:30:00Z"); // 18:00 IST on 1 April
    await expect(rosterService.publish(head(), INPUT, { now: later })).rejects.toMatchObject({ code: "FORBIDDEN", message: "This month is locked for attendance. Ask HR to correct it." });
    expect(repo.markPublished).not.toHaveBeenCalled();
  });

  it("the head may still publish a minute before the lock", async () => {
    await expect(rosterService.publish(head(), INPUT, { now: new Date("2027-04-01T12:29:00Z") })).resolves.toMatchObject({ status: "PUBLISHED" });
  });

  it("refuses a month that is not the 1st", async () => {
    await expect(rosterService.publish(head(), { ...INPUT, month: "2027-03-02" }, { now: NOW })).rejects.toBeTruthy();
    expect(repo.getDepartment).not.toHaveBeenCalled();
  });
});
