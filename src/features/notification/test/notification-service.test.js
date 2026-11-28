import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, makeActor } from "../../../../test-support/actors.js";

// AW4: notificationService - written on the caller's connection, own rows only, links internal, e-mail copy only after the commit.

const pendingAfterCommit = vi.hoisted(() => []);
vi.mock("@/lib/db/transaction", () => ({ afterCommit: vi.fn((conn, fn) => pendingAfterCommit.push({ conn, fn })), withTransaction: vi.fn() }));
vi.mock("@/lib/mail/mailer", () => ({ sendMail: vi.fn(async () => true) }));
const REPO = ["insertNotification", "listLatest", "countUnread", "listPage", "countAll", "markRead", "exists", "markAllRead", "getMailAddress", "existsSince"];
vi.mock("@/features/notification/repositories/notificationRepository", () => Object.fromEntries(REPO.map((n) => [n, vi.fn()])));

const repo = await import("@/features/notification/repositories/notificationRepository");
const { sendMail } = await import("@/lib/mail/mailer");
const { notificationService } = await import("@/features/notification/services/notificationService");

const ME = makeActor({ id: 20 });
const note = (patch = {}) => ({ campusId: 1, userId: 20, kind: "APPROVAL_ASSIGNED", title: "Waiting for you: APR-2026-000012", body: "Document sent by Ravi needs your decision.", href: "/approvals/55", source: { module: "approval", id: 55 }, ...patch });
const row = (patch = {}) => ({ id: 7, kind: "APPROVAL_ASSIGNED", title: "Waiting for you: APR-2026-000012", body: "Document sent by Ravi.", href: "/approvals/55", read_at: null, created_at: new Date("2026-11-23T04:00:00Z"), ...patch });

beforeEach(() => {
  vi.clearAllMocks();
  pendingAfterCommit.length = 0;
  repo.insertNotification.mockResolvedValue(41);
  repo.listLatest.mockResolvedValue([row(), row({ id: 6, read_at: new Date("2026-11-23T05:00:00Z") })]);
  repo.countUnread.mockResolvedValue(1);
  repo.listPage.mockResolvedValue([row()]);
  repo.countAll.mockResolvedValue(1);
  repo.markRead.mockResolvedValue(1);
  repo.exists.mockResolvedValue(true);
  repo.markAllRead.mockResolvedValue(3);
  repo.getMailAddress.mockResolvedValue("asha@example.test");
  repo.existsSince.mockResolvedValue(true);
  process.env.APP_URL = "https://medinex.test";
});

describe("notify", () => {
  it("writes the row on the caller's connection and returns its id", async () => {
    expect(await notificationService.notify(TX, note())).toBe(41);
    expect(repo.insertNotification).toHaveBeenCalledWith(expect.objectContaining({ campusId: 1, userId: 20, kind: "APPROVAL_ASSIGNED", href: "/approvals/55", source: { module: "approval", id: 55 }, email: false }), TX);
    expect(pendingAfterCommit).toHaveLength(0); // no e-mail unless asked
  });

  it("refuses an external link before anything is written", async () => {
    await expect(notificationService.notify(TX, note({ href: "https://evil.example/x" }))).rejects.toThrow();
    await expect(notificationService.notify(TX, note({ href: "//evil.example" }))).rejects.toThrow();
    expect(repo.insertNotification).not.toHaveBeenCalled();
  });

  it("queues the e-mail copy for AFTER the commit, and sends it to the person's own address with an absolute link", async () => {
    await notificationService.notify(TX, note({ email: true }));
    expect(sendMail).not.toHaveBeenCalled(); // nothing during the transaction
    expect(pendingAfterCommit).toHaveLength(1);
    expect(pendingAfterCommit[0].conn).toBe(TX);
    await pendingAfterCommit[0].fn();
    expect(repo.getMailAddress).toHaveBeenCalledWith(20);
    expect(sendMail).toHaveBeenCalledWith({ to: "asha@example.test", subject: "Waiting for you: APR-2026-000012", text: expect.stringContaining("https://medinex.test/approvals/55") });
  });

  it("sends no e-mail to a person without an address", async () => {
    repo.getMailAddress.mockResolvedValue(null);
    await notificationService.notify(TX, note({ email: true }));
    await pendingAfterCommit[0].fn();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("notifyMany writes one row per person, never twice for the same person", async () => {
    expect(await notificationService.notifyMany(TX, [20, 21, 20, "21", 0], note())).toBe(2);
    expect(repo.insertNotification.mock.calls.map(([n]) => n.userId)).toEqual([20, 21]);
  });
});

describe("reading: own notifications only", () => {
  it("the bell gets the newest 20 and the unread count of the actor at the active campus", async () => {
    const summary = await notificationService.getSummary(ME);
    expect(repo.listLatest).toHaveBeenCalledWith(20, 1, 20);
    expect(repo.countUnread).toHaveBeenCalledWith(20, 1);
    expect(summary.unreadCount).toBe(1);
    expect(summary.notifications[0]).toEqual({ id: 7, kind: "APPROVAL_ASSIGNED", title: "Waiting for you: APR-2026-000012", body: "Document sent by Ravi.", href: "/approvals/55", createdAt: "2026-11-23T04:00:00.000Z", read: false });
    expect(summary.notifications[1].read).toBe(true);
  });

  it("never blocks the page: a read failure gives an empty bell", async () => {
    repo.listLatest.mockRejectedValue(new Error("Table 'notifications' doesn't exist"));
    expect(await notificationService.getSummary(ME)).toEqual({ notifications: [], unreadCount: 0 });
  });

  it("an actor without a campus sees nothing", async () => {
    expect(await notificationService.getSummary({ ...ME, activeCampusId: null })).toEqual({ notifications: [], unreadCount: 0 });
    expect(repo.listLatest).not.toHaveBeenCalled();
  });

  it("the full list is paginated and can show unread only", async () => {
    const result = await notificationService.list(ME, { unread: "1", page: "2" });
    expect(repo.listPage).toHaveBeenCalledWith(20, 1, { unreadOnly: true }, 2);
    expect(result).toMatchObject({ total: 1, unreadCount: 1, page: 2, filters: { unread: true } });
  });
});

describe("marking read", () => {
  it("marks one of my own notifications read (the user id comes from the session, never from input)", async () => {
    expect(await notificationService.markRead(ME, "7")).toEqual({ id: 7, read: true });
    expect(repo.markRead).toHaveBeenCalledWith(20, 1, 7);
  });

  it("someone else's (or an unknown) notification is not found", async () => {
    repo.markRead.mockResolvedValue(0);
    repo.exists.mockResolvedValue(false);
    await expect(notificationService.markRead(ME, 99)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("an already read one is fine", async () => {
    repo.markRead.mockResolvedValue(0);
    expect(await notificationService.markRead(ME, 7)).toEqual({ id: 7, read: true });
  });

  it("refuses a bad id", async () => {
    await expect(notificationService.markRead(ME, "abc")).rejects.toThrow();
  });

  it("mark all read touches only my rows", async () => {
    expect(await notificationService.markAllRead(ME)).toEqual({ marked: 3 });
    expect(repo.markAllRead).toHaveBeenCalledWith(20, 1);
  });
});

describe("existsSince", () => {
  const ask = (patch = {}) => ({ campusId: 1, kind: "LEAVE_REMINDER", source: { module: "leave_application", id: 500 }, since: new Date("2027-03-09T18:30:00.000Z"), ...patch });

  it("asks the repository whether a note of this kind about this record was written since the time, on the caller's connection", async () => {
    await expect(notificationService.existsSince(TX, ask())).resolves.toBe(true);
    expect(repo.existsSince).toHaveBeenCalledWith({ campusId: 1, kind: "LEAVE_REMINDER", source: { module: "leave_application", id: 500 }, since: new Date("2027-03-09T18:30:00.000Z") }, TX);
  });

  it("refuses a bad time, kind or source before asking", async () => {
    await expect(notificationService.existsSince(TX, ask({ since: "yesterday" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(notificationService.existsSince(TX, ask({ kind: "lower" }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(notificationService.existsSince(TX, ask({ source: { module: "x", id: 0 } }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(notificationService.existsSince(TX, ask({ source: null }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(repo.existsSince).not.toHaveBeenCalled();
  });
});
