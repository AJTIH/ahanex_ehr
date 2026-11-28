import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.3" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/user/repositories/userAdminRepository", () => ({ findUsernames: vi.fn(async () => new Map()) }));
vi.mock("@/features/bis/repositories/etlRepository", () => ({
  getSettings: vi.fn(),
  listWatermarks: vi.fn(),
  latestRunPerDataset: vi.fn(),
  listRuns: vi.fn(),
  countRuns: vi.fn(),
  hasActiveRun: vi.fn(),
  getWatermark: vi.fn(),
  insertManualRun: vi.fn(),
  addLog: vi.fn(),
  getRun: vi.fn(),
  cancelQueued: vi.fn(),
  setSetting: vi.fn(),
  listLogs: vi.fn(),
}));

const repo = await import("@/features/bis/repositories/etlRepository");
const { auditService } = await import("@/services/auditService");
const { bisFetchService } = await import("@/features/bis/services/bisFetchService");

const viewer = makeActor({ permissions: ["BIS.FETCH.VIEW"] });
const runner = makeActor({ permissions: ["BIS.FETCH.VIEW", "BIS.FETCH.RUN"] });
const manager = makeActor({ permissions: ["BIS.FETCH.VIEW", "BIS.FETCH.RUN", "BIS.FETCH.MANAGE"] });
const SINCE = { datasetCode: "connectivity-check", mode: "since_last_success" };

beforeEach(() => {
  vi.clearAllMocks();
  repo.getSettings.mockResolvedValue({});
  repo.listWatermarks.mockResolvedValue(new Map());
  repo.latestRunPerDataset.mockResolvedValue(new Map());
  repo.listRuns.mockResolvedValue([]);
  repo.countRuns.mockResolvedValue(0);
  repo.hasActiveRun.mockResolvedValue(false);
  repo.getWatermark.mockResolvedValue(null);
  repo.insertManualRun.mockResolvedValue(901);
  repo.getRun.mockResolvedValue({ id: 901, dataset_code: "connectivity-check" });
  repo.cancelQueued.mockResolvedValue(true);
  repo.listLogs.mockResolvedValue([]);
});

authorizationCases({ name: "bisFetchService.getOverview", right: "BIS.FETCH.VIEW", call: (a) => bisFetchService.getOverview(a), untouched: () => expect(repo.getSettings).not.toHaveBeenCalled() });
authorizationCases({ name: "bisFetchService.getRunLogs", right: "BIS.FETCH.VIEW", call: (a) => bisFetchService.getRunLogs(a, 5), untouched: () => expect(repo.listLogs).not.toHaveBeenCalled() });
authorizationCases({ name: "bisFetchService.requestRun", right: "BIS.FETCH.RUN", call: (a) => bisFetchService.requestRun(a, SINCE), untouched: () => expect(repo.insertManualRun).not.toHaveBeenCalled() });
authorizationCases({ name: "bisFetchService.cancelRun", right: "BIS.FETCH.RUN", call: (a) => bisFetchService.cancelRun(a, 901), untouched: () => expect(repo.cancelQueued).not.toHaveBeenCalled() });
authorizationCases({
  name: "bisFetchService.saveSettings",
  right: "BIS.FETCH.MANAGE",
  call: (a) => bisFetchService.saveSettings(a, { nightlyEnabled: true, nightlyTime: "02:00", recheckDays: 2 }),
  untouched: () => expect(repo.setSetting).not.toHaveBeenCalled(),
});

describe("bisFetchService.getOverview", () => {
  it("reports what the viewer may do", async () => {
    await expect(bisFetchService.getOverview(viewer)).resolves.toMatchObject({ available: true, canRun: false, canManage: false });
    await expect(bisFetchService.getOverview(manager)).resolves.toMatchObject({ canRun: true, canManage: true });
  });

  it("lists the datasets with the stored schedule", async () => {
    repo.getSettings.mockResolvedValue({ nightly_enabled: "0", nightly_time: "03:00", recheck_days: "5" });
    const overview = await bisFetchService.getOverview(viewer);
    expect(overview.schedule).toEqual({ enabled: false, time: "03:00", recheckDays: 5 });
    expect(overview.datasets.map((d) => d.code)).toContain("connectivity-check");
  });

  it("says the worker is offline without a recent heartbeat and online with one", async () => {
    await expect((await bisFetchService.getOverview(viewer)).worker.online).toBe(false);
    repo.getSettings.mockResolvedValue({ worker_heartbeat_at: new Date(Date.now() - 20_000) });
    expect((await bisFetchService.getOverview(viewer)).worker.online).toBe(true);
    repo.getSettings.mockResolvedValue({ worker_heartbeat_at: new Date(Date.now() - 10 * 60_000) });
    expect((await bisFetchService.getOverview(viewer)).worker.online).toBe(false);
  });

  it("is a notice, not an error, when the analytics database is not set up", async () => {
    repo.getSettings.mockRejectedValue(Object.assign(new Error("no db"), { code: "ER_BAD_DB_ERROR" }));
    await expect(bisFetchService.getOverview(runner)).resolves.toEqual({ available: false, canRun: true, canManage: false });
  });

  it("still throws an unexpected database error", async () => {
    repo.getSettings.mockRejectedValue(new Error("disk on fire"));
    await expect(bisFetchService.getOverview(viewer)).rejects.toThrow("disk on fire");
  });

  it("pages the history by 15 and clamps a page below 1", async () => {
    await bisFetchService.getOverview(viewer, { page: 3 });
    expect(repo.listRuns).toHaveBeenCalledWith({ days: 90, limit: 15, offset: 30 });
    await bisFetchService.getOverview(viewer, { page: -4 });
    expect(repo.listRuns).toHaveBeenLastCalledWith({ days: 90, limit: 15, offset: 0 });
  });
});

describe("bisFetchService.requestRun", () => {
  it("queues a run, logs it and audits it", async () => {
    await expect(bisFetchService.requestRun(runner, SINCE)).resolves.toEqual({ queued: ["Oracle connectivity check"], skipped: [] });
    expect(repo.insertManualRun).toHaveBeenCalledWith(expect.objectContaining({ datasetCode: "connectivity-check", userId: runner.id }));
    expect(repo.addLog).toHaveBeenCalledWith(901, "INFO", expect.stringContaining(runner.username));
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BIS_FETCH_REQUESTED", entityType: "etl_job_runs", entityId: 901, actorUserId: runner.id }));
  });

  it("does not queue a dataset that is already waiting or running", async () => {
    repo.hasActiveRun.mockResolvedValue(true);
    await expect(bisFetchService.requestRun(runner, SINCE)).resolves.toEqual({ queued: [], skipped: ["Oracle connectivity check"] });
    expect(repo.insertManualRun).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("'ALL' queues every enabled dataset", async () => {
    const result = await bisFetchService.requestRun(runner, { datasetCode: "ALL", mode: "since_last_success" });
    expect(result.queued.length).toBeGreaterThan(0);
  });

  it("refuses a dataset that does not exist and queues nothing", async () => {
    await expect(bisFetchService.requestRun(runner, { ...SINCE, datasetCode: "no-such-set" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.insertManualRun).not.toHaveBeenCalled();
  });

  it("refuses a bad request body (range without dates) before touching the database", async () => {
    await expect(bisFetchService.requestRun(runner, { ...SINCE, mode: "range" })).rejects.toThrow();
    expect(repo.insertManualRun).not.toHaveBeenCalled();
  });

  it("a snapshot dataset is queued without a window", async () => {
    await bisFetchService.requestRun(runner, SINCE);
    expect(repo.insertManualRun).toHaveBeenCalledWith(expect.objectContaining({ from: null, to: null }));
  });
});

describe("bisFetchService.cancelRun", () => {
  it("cancels a waiting run, logs and audits it", async () => {
    await bisFetchService.cancelRun(runner, 901);
    expect(repo.cancelQueued).toHaveBeenCalledWith(901);
    expect(repo.addLog).toHaveBeenCalledWith(901, "WARN", expect.stringContaining(runner.username));
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "BIS_FETCH_CANCELLED", entityId: 901 }));
  });

  it("is NOT_FOUND for a run that does not exist", async () => {
    repo.getRun.mockResolvedValue(null);
    await expect(bisFetchService.cancelRun(runner, 12345)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("is a conflict for a run that has already started", async () => {
    repo.cancelQueued.mockResolvedValue(false);
    await expect(bisFetchService.cancelRun(runner, 901)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("bisFetchService.saveSettings", () => {
  it("stores the three settings and audits old and new values", async () => {
    repo.getSettings.mockResolvedValue({ nightly_enabled: "1", nightly_time: "01:30", recheck_days: "3" });
    await bisFetchService.saveSettings(manager, { nightlyEnabled: false, nightlyTime: "02:15", recheckDays: "4" });
    expect(repo.setSetting).toHaveBeenCalledWith("nightly_enabled", "0", manager.id);
    expect(repo.setSetting).toHaveBeenCalledWith("nightly_time", "02:15", manager.id);
    expect(repo.setSetting).toHaveBeenCalledWith("recheck_days", "4", manager.id);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "BIS_FETCH_SETTINGS_CHANGED",
        oldValues: { enabled: true, time: "01:30", recheckDays: 3 },
        newValues: { enabled: false, time: "02:15", recheckDays: 4 },
      }),
    );
  });

  it("refuses an invalid time or re-check days and stores nothing", async () => {
    await expect(bisFetchService.saveSettings(manager, { nightlyEnabled: true, nightlyTime: "25:00", recheckDays: 1 })).rejects.toThrow();
    await expect(bisFetchService.saveSettings(manager, { nightlyEnabled: true, nightlyTime: "01:00", recheckDays: 99 })).rejects.toThrow();
    expect(repo.setSetting).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });
});

describe("bisFetchService.getRunLogs", () => {
  it("maps the rows for the dialog", async () => {
    repo.listLogs.mockResolvedValue([{ id: "7", logged_at: new Date("2026-11-24T01:00:00Z"), level: "INFO", message: "Started" }]);
    await expect(bisFetchService.getRunLogs(viewer, "5")).resolves.toEqual([{ id: 7, time: "2026-11-24T01:00:00.000Z", level: "INFO", message: "Started" }]);
    expect(repo.listLogs).toHaveBeenCalledWith(5);
  });
});
