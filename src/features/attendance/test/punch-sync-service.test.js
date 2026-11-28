import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/lib/zk/zk-readonly", () => ({ isZkConfigured: vi.fn(() => true) }));
vi.mock("@/features/attendance/repositories/attendancePunchRepository", () => ({
  getState: vi.fn(),
  lockState: vi.fn(),
  updateState: vi.fn(),
  advanceLastPunch: vi.fn(),
  findEmploymentIdsByEmpNo: vi.fn(),
  rematchUnmatched: vi.fn(),
  insertPunches: vi.fn(),
  stats: vi.fn(),
  upsertTerminals: vi.fn(),
  listTerminals: vi.fn(),
  getTerminal: vi.fn(),
  setTerminalCounts: vi.fn(),
  createRun: vi.fn(),
  addRunBatch: vi.fn(),
  addRunRematch: vi.fn(),
  finishRun: vi.fn(),
  failStaleRunning: vi.fn(),
  listRuns: vi.fn(),
  countRuns: vi.fn(),
  lastOkRunAt: vi.fn(),
  lastRunStartedAt: vi.fn(),
}));

const repo = await import("@/features/attendance/repositories/attendancePunchRepository");
const { auditService } = await import("@/services/auditService");
const { withTransaction } = await import("@/lib/db/transaction");
const zk = await import("@/lib/zk/zk-readonly");
const { punchSyncService } = await import("@/features/attendance/services/punchSyncService");

const CAMPUS = 1;
const NOW = Date.UTC(2026, 10, 25, 8, 30, 0); // 2026-11-25 14:00 India time
const STATE = { id: 5, campusId: CAMPUS, enabled: true, intervalMinutes: 2, startDate: "2026-10-01", lastSourceId: 1000, runRequestedAt: null, heartbeatAt: null, lastPunchAt: null };
const row = (id, over = {}) => ({ id, emp_code: "1001", punch_time: "2026-11-25 13:50:27.000000", punch_state: "1", verify_type: 18, terminal_sn: "SN1", terminal_alias: "GATE", area_alias: "MAIN", ...over });
const rowsFrom = (from, count) => Array.from({ length: count }, (_, i) => row(from + i));
const reader = () => ({ readAfter: vi.fn(), firstIdAtOrAfter: vi.fn(), maxId: vi.fn() });
const admin = () => makeActor({ id: 10, permissions: ["HR.PUNCHSYNC.VIEW", "HR.PUNCHSYNC.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  zk.isZkConfigured.mockReturnValue(true);
  repo.getState.mockResolvedValue({ ...STATE });
  repo.lockState.mockResolvedValue({ ...STATE });
  repo.createRun.mockResolvedValue(77);
  repo.findEmploymentIdsByEmpNo.mockResolvedValue(new Map([["1001", 11]]));
  repo.insertPunches.mockImplementation(async (_campus, punches) => punches.length);
  repo.rematchUnmatched.mockResolvedValue(0);
  repo.getTerminal.mockResolvedValue({ id: 3, terminalSn: "SN1", countsForAttendance: true });
  repo.listTerminals.mockResolvedValue([]);
  repo.listRuns.mockResolvedValue([]);
  repo.countRuns.mockResolvedValue(0);
  repo.stats.mockResolvedValue({ punchesToday: 5, unmatched: 1, badTime: 0 });
  repo.lastOkRunAt.mockResolvedValue(new Date(NOW - 60_000).toISOString());
});

describe("punchSyncService.runOnce", () => {
  it("does nothing when the sync is switched off and the poll is the scheduled one", async () => {
    repo.getState.mockResolvedValue({ ...STATE, enabled: false });
    const r = reader();
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(result.status).toBe("SKIPPED");
    expect(r.readAfter).not.toHaveBeenCalled();
    expect(repo.createRun).not.toHaveBeenCalled();
  });

  it("a manual run works even when the sync is switched off", async () => {
    repo.getState.mockResolvedValue({ ...STATE, enabled: false });
    const r = reader();
    r.readAfter.mockResolvedValue([]);
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "MANUAL", nowMs: NOW });
    expect(result.status).toBe("OK");
    expect(repo.createRun).toHaveBeenCalledWith(CAMPUS, "MANUAL");
  });

  it("the first run starts just before the first row uploaded on the start day, and copies nothing older", async () => {
    repo.getState.mockResolvedValue({ ...STATE, lastSourceId: null });
    const r = reader();
    r.firstIdAtOrAfter.mockResolvedValue(5000);
    r.readAfter.mockResolvedValue([]);
    await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(r.firstIdAtOrAfter).toHaveBeenCalledWith("2026-10-01");
    expect(repo.updateState).toHaveBeenCalledWith(CAMPUS, { lastSourceId: 4999 });
    expect(r.readAfter).toHaveBeenCalledWith(4999, 5000);
  });

  it("the first run with nothing uploaded since the start day starts at the newest id", async () => {
    repo.getState.mockResolvedValue({ ...STATE, lastSourceId: null });
    const r = reader();
    r.firstIdAtOrAfter.mockResolvedValue(null);
    r.maxId.mockResolvedValue(6_247_731);
    r.readAfter.mockResolvedValue([]);
    await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(repo.updateState).toHaveBeenCalledWith(CAMPUS, { lastSourceId: 6_247_731 });
  });

  it("copies a batch in ONE transaction: the punches, the devices, the watermark and the run counts use the same connection", async () => {
    const r = reader();
    r.readAfter.mockResolvedValueOnce([row(1001), row(1002, { emp_code: "9999" })]).mockResolvedValueOnce([]);
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(withTransaction).toHaveBeenCalled();
    expect(repo.insertPunches.mock.calls[0][2]).toBe(TX);
    expect(repo.upsertTerminals.mock.calls[0][2]).toBe(TX);
    expect(repo.updateState).toHaveBeenCalledWith(CAMPUS, { lastSourceId: 1002 }, undefined, TX);
    expect(repo.advanceLastPunch).toHaveBeenCalledWith(CAMPUS, "2026-11-25 08:20:27.000", TX);
    expect(repo.addRunBatch).toHaveBeenCalledWith(77, expect.objectContaining({ fromSourceId: 1000, toSourceId: 1002, read: 2, inserted: 2, matched: 1, unmatched: 1, badTime: 0 }), TX);
    expect(result).toEqual({ status: "OK", rowsRead: 2, rowsInserted: 2, rowsMatched: 1, rowsUnmatched: 1, rowsBadTime: 0 });
    expect(repo.finishRun).toHaveBeenCalledWith(77, { status: "OK" });
  });

  it("matches by Emp No, trimming the code first", async () => {
    const r = reader();
    r.readAfter.mockResolvedValueOnce([row(1001, { emp_code: " 1001 " })]).mockResolvedValueOnce([]);
    await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(repo.findEmploymentIdsByEmpNo).toHaveBeenCalledWith(CAMPUS, ["1001"]);
    expect(repo.insertPunches.mock.calls[0][1][0]).toMatchObject({ matchStatus: "MATCHED", employmentId: 11 });
  });

  it("a punch with a bad device clock does not move the last punch time", async () => {
    const r = reader();
    r.readAfter.mockResolvedValueOnce([row(1001, { punch_time: "2000-02-01 01:01:20.000000" })]).mockResolvedValueOnce([]);
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(repo.advanceLastPunch).not.toHaveBeenCalled();
    expect(result.rowsBadTime).toBe(1);
  });

  it("keeps reading while batches are full, and stops at the first short batch", async () => {
    const r = reader();
    r.readAfter.mockResolvedValueOnce(rowsFrom(1001, 5000)).mockResolvedValueOnce(rowsFrom(6001, 3));
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(r.readAfter).toHaveBeenCalledTimes(2);
    expect(r.readAfter.mock.calls[1][0]).toBe(6000); // the watermark moved to the last id of the first batch
    expect(result.rowsRead).toBe(5003);
  });

  it("takes at most 20 batches in one run", async () => {
    const r = reader();
    let next = 1001;
    r.readAfter.mockImplementation(async () => {
      const batch = rowsFrom(next, 5000);
      next += 5000;
      return batch;
    });
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(r.readAfter).toHaveBeenCalledTimes(20);
    expect(result.status).toBe("OK");
  });

  it("a failing read records the run as FAILED with a fixed message that holds no host, user, password or driver text, and writes nothing", async () => {
    const r = reader();
    r.readAfter.mockRejectedValue(new Error("Access denied for user 'webadmin'@'192.168.22.170' (using password: YES) at 192.168.10.88"));
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(result.status).toBe("FAILED");
    expect(repo.insertPunches).not.toHaveBeenCalled();
    expect(repo.updateState).not.toHaveBeenCalledWith(CAMPUS, expect.objectContaining({ lastSourceId: expect.any(Number) }), undefined, expect.anything());
    const [, finish] = repo.finishRun.mock.calls[0];
    expect(finish.status).toBe("FAILED");
    expect(finish.errorMessage).toBe("The punch sync failed. See the worker log.");
    expect(finish.errorMessage).not.toMatch(/webadmin|192\.168|password|denied/i);
  });

  it("a source error that carries a cause is reported as 'The ZK database could not be read.'", async () => {
    const r = reader();
    r.readAfter.mockRejectedValue(Object.assign(new Error("The ZK database could not be read."), { cause: new Error("ECONNREFUSED 192.168.10.88:3306") }));
    await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(repo.finishRun.mock.calls[0][1].errorMessage).toBe("The ZK database could not be read.");
  });

  it("a failure inside the batch's transaction fails the run, and the watermark update was part of that same transaction", async () => {
    const r = reader();
    r.readAfter.mockResolvedValue([row(1001)]);
    repo.insertPunches.mockRejectedValue(new Error("Duplicate entry for key with row data (1001, ...)"));
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(result.status).toBe("FAILED");
    expect(repo.updateState).not.toHaveBeenCalledWith(CAMPUS, { lastSourceId: 1001 }, undefined, TX); // never reached: the insert came first
    expect(repo.finishRun.mock.calls[0][1].errorMessage).not.toMatch(/Duplicate|row data/);
  });

  it("re-matches earlier unmatched punches after the batches and adds them to the run", async () => {
    const r = reader();
    r.readAfter.mockResolvedValue([]);
    repo.rematchUnmatched.mockResolvedValue(4);
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(repo.rematchUnmatched).toHaveBeenCalledWith(CAMPUS, TX);
    expect(repo.addRunRematch).toHaveBeenCalledWith(77, 4, TX);
    expect(result.rowsMatched).toBe(4);
  });

  it("an empty poll is a successful run that changes nothing", async () => {
    const r = reader();
    r.readAfter.mockResolvedValue([]);
    const result = await punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger: "SCHEDULE", nowMs: NOW });
    expect(result).toEqual({ status: "OK", rowsRead: 0, rowsInserted: 0, rowsMatched: 0, rowsUnmatched: 0, rowsBadTime: 0 });
    expect(repo.insertPunches).not.toHaveBeenCalled();
  });
});

describe("punchSyncService.getStatus", () => {
  it("is refused without the View right, also when it is held for part of the campus only", async () => {
    await expect(punchSyncService.getStatus(makeActor({ permissions: ["DASHBOARD.VIEW"] }), { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const scoped = makeActor({ permissions: [], scoped: { "HR.PUNCHSYNC.VIEW": { departmentIds: [30] } } });
    await expect(punchSyncService.getStatus(scoped, { nowMs: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(punchSyncService.getStatus(null, { nowMs: NOW })).rejects.toBeTruthy();
    expect(repo.getState).not.toHaveBeenCalled();
  });

  it("never contains a credential, whatever the environment holds", async () => {
    process.env.ZK_DB_PASSWORD = "S3cret-Value-123";
    process.env.ZK_DB_USER = "medinex_ro";
    process.env.ZK_DB_HOST = "192.168.10.88";
    const status = await punchSyncService.getStatus(admin(), { nowMs: NOW });
    const text = JSON.stringify(status);
    expect(text).not.toContain("S3cret-Value-123");
    expect(text).not.toContain("medinex_ro");
    expect(text).not.toContain("192.168.10.88");
    expect(status.configured).toBe(true);
    delete process.env.ZK_DB_PASSWORD;
    delete process.env.ZK_DB_USER;
    delete process.env.ZK_DB_HOST;
  });

  it("says the worker is alive when its heartbeat is under 3 minutes old, and not when it is older or missing", async () => {
    repo.getState.mockResolvedValue({ ...STATE, heartbeatAt: new Date(NOW - 60_000).toISOString() });
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).workerAlive).toBe(true);
    repo.getState.mockResolvedValue({ ...STATE, heartbeatAt: new Date(NOW - 200_000).toISOString() });
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).workerAlive).toBe(false);
    repo.getState.mockResolvedValue({ ...STATE, heartbeatAt: null });
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).workerAlive).toBe(false);
  });

  it("is stale only when the sync is on, the worker is alive and no run finished OK within 3 intervals", async () => {
    const alive = new Date(NOW - 10_000).toISOString();
    repo.getState.mockResolvedValue({ ...STATE, heartbeatAt: alive });
    repo.lastOkRunAt.mockResolvedValue(new Date(NOW - 7 * 60_000).toISOString()); // 7 minutes > 3 x 2
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).stale).toBe(true);
    repo.lastOkRunAt.mockResolvedValue(new Date(NOW - 5 * 60_000).toISOString());
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).stale).toBe(false);
    repo.getState.mockResolvedValue({ ...STATE, enabled: false, heartbeatAt: alive });
    repo.lastOkRunAt.mockResolvedValue(null);
    expect((await punchSyncService.getStatus(admin(), { nowMs: NOW })).stale).toBe(false);
  });

  it("asks for today's numbers between the start and the end of the India day", async () => {
    await punchSyncService.getStatus(admin(), { nowMs: NOW });
    expect(repo.stats).toHaveBeenCalledWith(CAMPUS, { dayStartUtc: "2026-11-24 18:30:00.000", dayEndUtc: "2026-11-25 18:30:00.000" });
  });
});

describe("punchSyncService.saveSettings", () => {
  const input = { enabled: true, intervalMinutes: 5, startDate: "2026-10-01" };
  const startDay = (over) => ({ ...input, ...over });

  it("is refused without the Edit right (View alone, or Edit for part of the campus)", async () => {
    await expect(punchSyncService.saveSettings(makeActor({ permissions: ["HR.PUNCHSYNC.VIEW"] }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(punchSyncService.saveSettings(makeActor({ permissions: [], scoped: { "HR.PUNCHSYNC.EDIT": { organizationIds: [3] } } }), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.updateState).not.toHaveBeenCalled();
  });

  it("saves the settings and writes one audit row, in the same transaction, without secrets", async () => {
    await punchSyncService.saveSettings(admin(), input);
    expect(repo.updateState).toHaveBeenCalledWith(CAMPUS, { enabled: true, intervalMinutes: 5, startDate: "2026-10-01" }, 10, TX);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    const [entry, conn] = auditService.record.mock.calls[0];
    expect(conn).toBe(TX);
    expect(entry).toMatchObject({ eventType: "PUNCH_SYNC_SETTINGS_CHANGED", actorUserId: 10, newValues: { enabled: true, intervalMinutes: 5, startDate: "2026-10-01" } });
    expect(JSON.stringify(entry)).not.toMatch(/password|ZK_DB/i);
  });

  it("refuses to change the start day after the first import, and accepts the same day", async () => {
    repo.lockState.mockResolvedValue({ ...STATE, lastSourceId: 1234 });
    await expect(punchSyncService.saveSettings(admin(), startDay({ startDate: "2026-10-05" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "The start day cannot change after the first import." });
    await expect(punchSyncService.saveSettings(admin(), startDay({ startDate: "2026-10-01" }))).resolves.toEqual({ ok: true });
  });

  it("the start day may change before the first import", async () => {
    repo.lockState.mockResolvedValue({ ...STATE, lastSourceId: null });
    await expect(punchSyncService.saveSettings(admin(), startDay({ startDate: "2026-10-05" }))).resolves.toEqual({ ok: true });
  });

  it("refuses an interval outside 1 to 60 before touching the database", async () => {
    await expect(punchSyncService.saveSettings(admin(), startDay({ intervalMinutes: 0 }))).rejects.toBeTruthy();
    await expect(punchSyncService.saveSettings(admin(), startDay({ intervalMinutes: 61 }))).rejects.toBeTruthy();
    expect(repo.lockState).not.toHaveBeenCalled();
  });
});

describe("punchSyncService.requestRun", () => {
  it("asks the worker to poll now, with an audit row", async () => {
    await punchSyncService.requestRun(admin());
    expect(repo.updateState).toHaveBeenCalledWith(CAMPUS, { runRequestedAt: "NOW" }, 10, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "PUNCH_SYNC_RUN_REQUESTED" });
  });

  it("is refused while the ZK settings are missing, and without the Edit right", async () => {
    zk.isZkConfigured.mockReturnValue(false);
    await expect(punchSyncService.requestRun(admin())).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    zk.isZkConfigured.mockReturnValue(true);
    await expect(punchSyncService.requestRun(makeActor({ permissions: ["HR.PUNCHSYNC.VIEW"] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repo.updateState).not.toHaveBeenCalled();
  });
});

describe("punchSyncService.setTerminalCounts", () => {
  it("switches a device off for attendance and audits it", async () => {
    await punchSyncService.setTerminalCounts(admin(), { terminalId: 3, countsForAttendance: false });
    expect(repo.setTerminalCounts).toHaveBeenCalledWith(CAMPUS, 3, false, 10, TX);
    expect(auditService.record.mock.calls[0][0]).toMatchObject({ eventType: "PUNCH_TERMINAL_CHANGED", entityType: "attendance_terminals", newValues: { terminalSn: "SN1", countsForAttendance: false } });
  });

  it("does nothing, and writes no audit row, when the value is already that", async () => {
    await punchSyncService.setTerminalCounts(admin(), { terminalId: 3, countsForAttendance: true });
    expect(repo.setTerminalCounts).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses a device of another campus (not found) and a user without the Edit right", async () => {
    repo.getTerminal.mockResolvedValue(null);
    await expect(punchSyncService.setTerminalCounts(admin(), { terminalId: 99, countsForAttendance: false })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(punchSyncService.setTerminalCounts(makeActor({ permissions: ["HR.PUNCHSYNC.VIEW"] }), { terminalId: 3, countsForAttendance: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("punchSyncService.listRuns", () => {
  it("pages the runs, bounded", async () => {
    repo.countRuns.mockResolvedValue(35);
    const result = await punchSyncService.listRuns(admin(), { page: 2, pageSize: 10 });
    expect(repo.listRuns).toHaveBeenCalledWith(CAMPUS, { limit: 10, offset: 10 });
    expect(result).toMatchObject({ total: 35, page: 2, pageSize: 10 });
    await expect(punchSyncService.listRuns(admin(), { pageSize: 500 })).rejects.toBeTruthy();
    await expect(punchSyncService.listRuns(makeActor({ permissions: [] }), {})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
