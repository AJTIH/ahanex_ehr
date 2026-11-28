import "server-only";
import { afterCommit } from "@/lib/db/transaction";
import { errors } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { sendMail } from "@/lib/mail/mailer";
import { PAGE_SIZE, parsePage } from "@/lib/pagination";
import * as notificationRepository from "@/features/notification/repositories/notificationRepository";
import { BELL_LIMIT, notificationIdSchema, notifySchema } from "@/features/notification/validations/notification-validation";

// The notification engine (milestone M3b; its first table, `notifications`, arrives with approval slice AW4 - migration 0057, owner
// decision OQ6). The ONE owner of the table (rule 2): other modules call notify() inside THEIR transaction, so a notification exists
// exactly when the event committed. Reads are always the actor's own rows at the active campus (server-checked, never from input).
// In-app first; an e-mail copy (when the caller asks, behind its own switch) is sent AFTER the commit, best effort - a mail failure
// never undoes the event. A notification never carries a sensitive value: callers pass a request number, a kind of record and a name.
//   notification (read shape): { id, kind, title, body, href, createdAt (ISO string), read (boolean) }

const iso = (value) => (value ? new Date(value).toISOString() : null);
const shape = (row) => ({ id: Number(row.id), kind: row.kind, title: row.title, body: row.body ?? null, href: row.href ?? null, createdAt: iso(row.created_at), read: row.read_at != null });
const own = (actor) => {
  if (!actor?.id || actor.activeCampusId == null) throw errors.forbidden();
  return { userId: Number(actor.id), campusId: Number(actor.activeCampusId) };
};

// The e-mail copy: the same title and text plus the link, sent to the person's own address after the commit.
async function sendCopy({ userId, title, body, href }) {
  const to = await notificationRepository.getMailAddress(userId);
  if (!to) return false;
  const link = href && process.env.APP_URL ? `${process.env.APP_URL}${href}` : null;
  const text = [body ?? title, link ? `Open: ${link}` : null, "", "This is an automatic message from Ahanex."].filter((line) => line !== null).join("\n");
  const sent = await sendMail({ to, subject: title, text });
  if (!sent) logger.warn("Notification e-mail not sent", { userId });
  return sent;
}

export const notificationService = {
  // One notification for one person, written on the caller's connection (same transaction as the event). Returns its id.
  //   { campusId, userId, kind, title, body?, href?, source?: { module, id }, email?: boolean }
  async notify(conn, input) {
    const data = notifySchema.parse(input);
    const id = await notificationRepository.insertNotification(data, conn);
    if (data.email) afterCommit(conn, () => sendCopy(data));
    return id;
  },

  // The same notification to several people (each id once; nobody twice). Returns how many were written.
  async notifyMany(conn, userIds, input) {
    let count = 0;
    for (const userId of [...new Set(userIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]) {
      await this.notify(conn, { ...input, userId });
      count += 1;
    }
    return count;
  },

  // Whether a notification of this kind about this record was written at or after `since` (a Date), at the campus. { campusId, kind, source: { module, id }, since }
  async existsSince(conn, { campusId, kind, source, since }) {
    if (!(since instanceof Date) || Number.isNaN(since.getTime())) throw errors.validation("Choose a valid time.");
    const sourceId = Number(source?.id);
    if (!Number.isInteger(Number(campusId)) || !/^[A-Z][A-Z0-9_]{1,39}$/.test(String(kind)) || !source?.module || !Number.isInteger(sourceId) || sourceId < 1) throw errors.validation("Choose a valid notification.");
    return notificationRepository.existsSince({ campusId: Number(campusId), kind, source: { module: String(source.module), id: sourceId }, since }, conn);
  },

  // The bell: the newest 20 and the unread count, the actor's own at the active campus. A failure here (for example before the
  // table exists) never blocks the page that shows the bell.
  async getSummary(actor) {
    if (!actor?.id || actor.activeCampusId == null) return { notifications: [], unreadCount: 0 };
    try {
      const { userId, campusId } = own(actor);
      const [rows, unreadCount] = await Promise.all([notificationRepository.listLatest(userId, campusId, BELL_LIMIT), notificationRepository.countUnread(userId, campusId)]);
      return { notifications: rows.map(shape), unreadCount };
    } catch (error) {
      logger.error("Notifications could not be read", { error });
      return { notifications: [], unreadCount: 0 };
    }
  },

  // The full list (paginated, newest first), optionally unread only.
  async list(actor, query = {}) {
    const { userId, campusId } = own(actor);
    const unreadOnly = query.unread === "1" || query.unread === true;
    const page = parsePage(query.page);
    const [rows, total, unreadCount] = await Promise.all([
      notificationRepository.listPage(userId, campusId, { unreadOnly }, page),
      notificationRepository.countAll(userId, campusId, { unreadOnly }),
      notificationRepository.countUnread(userId, campusId),
    ]);
    return { items: rows.map(shape), total, unreadCount, page, pageSize: PAGE_SIZE, filters: { unread: unreadOnly } };
  },

  // Marks one of my notifications read. Someone else's (or an unknown id) is "not found" - never revealed. Marking an already read
  // one is harmless. Personal view state: not an audited business change (recorded in open-questions, AW4).
  async markRead(actor, rawId) {
    const id = notificationIdSchema.parse(rawId);
    const { userId, campusId } = own(actor);
    const changed = await notificationRepository.markRead(userId, campusId, id);
    if (changed === 0 && !(await notificationRepository.exists(userId, campusId, id))) throw errors.notFound("Notification not found.");
    return { id, read: true };
  },

  async markAllRead(actor) {
    const { userId, campusId } = own(actor);
    return { marked: await notificationRepository.markAllRead(userId, campusId) };
  },
};
