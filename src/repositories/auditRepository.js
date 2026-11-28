import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. audit_events is append-only: there is intentionally no update or delete here.
export async function insertAuditEvent(entry, conn = db) {
  await conn.execute(
    `INSERT INTO audit_events
       (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, old_values, new_values, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.actorUserId ?? null,
      entry.campusId ?? null,
      entry.eventType,
      entry.entityType,
      entry.entityId ?? null,
      entry.summary.slice(0, 255),
      entry.oldValues ? JSON.stringify(entry.oldValues) : null,
      entry.newValues ? JSON.stringify(entry.newValues) : null,
      entry.ipAddress ?? null,
    ],
  );
}

// ---- Reading (the audit screen). Reads only; the table stays append-only. ----

// `start` inclusive, `end` exclusive, both Date. Every other filter is optional and always a bound parameter; LIKE
// wildcards in what a person typed are escaped. limit / offset are integers made by pageWindow() and inlined (mysql2
// prepared statements reject a bound LIMIT).
function where({ start, end, eventType, entityType, actor, q }) {
  const clauses = ["e.event_time >= ?", "e.event_time < ?"];
  const params = [start, end];
  const like = (text) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  if (eventType) {
    clauses.push("e.event_type = ?");
    params.push(eventType);
  }
  if (entityType) {
    clauses.push("e.entity_type = ?");
    params.push(entityType);
  }
  if (actor) {
    clauses.push("(u.username LIKE ? OR u.display_name LIKE ?)");
    params.push(like(actor), like(actor));
  }
  if (q) {
    clauses.push("e.summary LIKE ?");
    params.push(like(q));
  }
  return { sql: clauses.join(" AND "), params };
}

export async function searchEvents(filters, { limit, offset }, conn = db) {
  const { sql, params } = where(filters);
  const [rows] = await conn.execute(
    `SELECT e.id, e.event_time, e.event_type, e.entity_type, e.entity_id, e.summary, e.ip_address, e.actor_user_id,
            u.username AS actor_username, u.display_name AS actor_name,
            (e.old_values IS NOT NULL OR e.new_values IS NOT NULL) AS has_values
       FROM audit_events e
       LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE ${sql}
      ORDER BY e.event_time DESC, e.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params,
  );
  return rows;
}

export async function countEvents(filters, conn = db) {
  const { sql, params } = where(filters);
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM audit_events e LEFT JOIN users u ON u.id = e.actor_user_id WHERE ${sql}`,
    params,
  );
  return Number(rows[0].n);
}

// The event and record types that occur in the window: what the filter drop-downs offer.
export async function distinctTypes({ start, end }, conn = db) {
  const [events] = await conn.execute(
    "SELECT DISTINCT event_type AS value FROM audit_events WHERE event_time >= ? AND event_time < ? ORDER BY event_type",
    [start, end],
  );
  const [entities] = await conn.execute(
    "SELECT DISTINCT entity_type AS value FROM audit_events WHERE event_time >= ? AND event_time < ? ORDER BY entity_type",
    [start, end],
  );
  return { eventTypes: events.map((r) => r.value), entityTypes: entities.map((r) => r.value) };
}

export async function getEventValues(id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT id, event_type, summary, old_values, new_values FROM audit_events WHERE id = ? LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}
