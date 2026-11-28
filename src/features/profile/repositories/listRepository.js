import "server-only";
import { db } from "@/lib/db/mysql";
import { errors } from "@/lib/errors";
import { ROW_CONFLICT_MESSAGE } from "@/features/profile/lib/profile-constants";

// One repository shape for the four repeating-row tables (person_relatives, person_qualifications, person_registrations, person_experience).
// SQL only: which rows may be touched, the 100-row bound and the audit are the services' job. Every row is bound to its person: a row of
// another person is simply "not found", never read or written. A row's own updated_at is its optimistic-lock token, kept as ISO text with
// milliseconds built in SQL and written from the same text (no JS Date / time-zone conversion in between, as in profileRepository).

const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const TOKEN = "CONCAT(DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(updated_at) / 1000), 3, '0'), 'Z')";
const toDbTime = (iso) => iso.slice(0, 23).replace("T", " ");
const stale = () => errors.conflict(ROW_CONFLICT_MESSAGE);

// What the screen reads for a column of each kind.
const READ = {
  text: (value) => value ?? null,
  date: (value) => value ?? null,
  enum: (value) => value ?? null,
  id: (value) => (value === null || value === undefined ? null : Number(value)),
  int: (value) => (value === null || value === undefined ? null : Number(value)),
  decimal: (value) => (value === null || value === undefined ? null : Number(value)),
  bool: (value) => Boolean(Number(value)),
};
const WRITE = { bool: (value) => (value ? 1 : 0) };

// fields: [{ key: 'mrdNumber', column: 'mrd_number', type: 'text' | 'date' | 'enum' | 'id' | 'int' | 'bool' }] — the columns the user edits.
// readOnlyFields: columns that are read but never written from input (derived by the service, or set by a later slice) — same shape.
export function createRowRepository({ table, fields, readOnlyFields = [], orderBy }) {
  const readable = [...fields, ...readOnlyFields];
  const SELECT = `SELECT id, person_id, is_active, ${TOKEN} AS token, ${readable.map((f) => `${f.type === "date" ? DAY(f.column) : f.column} AS ${f.column}`).join(", ")} FROM ${table}`;
  const rowOf = (row) => ({
    id: Number(row.id),
    personId: Number(row.person_id),
    isActive: Boolean(Number(row.is_active)),
    updatedAt: row.token,
    ...Object.fromEntries(readable.map((f) => [f.key, READ[f.type](row[f.column])])),
  });
  const valuesOf = (data) => fields.map((f) => (WRITE[f.type] ? WRITE[f.type](data[f.key]) : (data[f.key] ?? null)));

  // The token a write sets: the current UTC millisecond, forced to be at least 1 ms after the expected one so a token never repeats.
  function nextToken(expectedUpdatedAt) {
    let nextMs = Date.now();
    if (expectedUpdatedAt != null) {
      const expectedMs = Date.parse(expectedUpdatedAt);
      if (Number.isNaN(expectedMs)) throw stale();
      if (nextMs <= expectedMs) nextMs = expectedMs + 1;
    }
    return new Date(nextMs).toISOString();
  }

  return {
    table,

    // Active rows first, then removed ones (only when asked). Bounded: 100 active rows per person at most, and as many removed ones.
    async list(personId, { includeInactive = false } = {}, conn = db) {
      const limit = includeInactive ? 200 : 100;
      const [rows] = await conn.execute(
        `${SELECT} WHERE person_id = ?${includeInactive ? "" : " AND is_active = 1"} ORDER BY is_active DESC, ${orderBy ?? "id"} LIMIT ${limit}`,
        [personId],
      );
      return rows.map(rowOf);
    },

    // The row of THIS person, locked for the rest of the transaction; null when it does not exist or belongs to someone else.
    async getForUpdate(personId, id, conn = db) {
      const [rows] = await conn.execute(`${SELECT} WHERE id = ? AND person_id = ? LIMIT 1 FOR UPDATE`, [id, personId]);
      return rows[0] ? rowOf(rows[0]) : null;
    },

    async countActive(personId, conn = db) {
      const [rows] = await conn.execute(`SELECT COUNT(*) AS n FROM ${table} WHERE person_id = ? AND is_active = 1`, [personId]);
      return Number(rows[0].n);
    },

    // Returns { id, updatedAt }. `extra` = { column: value } of derived columns (e.g. total_years) written with the row.
    async insert(personId, data, userId, conn = db, extra = {}) {
      const token = nextToken(null);
      const extraColumns = Object.keys(extra);
      const columns = ["person_id", ...fields.map((f) => f.column), ...extraColumns, "updated_at", "created_by", "updated_by"];
      const [result] = await conn.execute(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        [personId, ...valuesOf(data), ...extraColumns.map((c) => extra[c]), toDbTime(token), userId ?? null, userId ?? null],
      );
      return { id: Number(result.insertId), updatedAt: token };
    },

    // One guarded UPDATE: it changes the row only while it still carries the token the caller loaded. Returns the new token.
    async update(personId, id, data, expectedUpdatedAt, userId, conn = db, extra = {}) {
      const token = nextToken(expectedUpdatedAt);
      const extraColumns = Object.keys(extra);
      const sets = [...fields.map((f) => `${f.column} = ?`), ...extraColumns.map((c) => `${c} = ?`), "updated_at = ?", "updated_by = ?"];
      const [result] = await conn.execute(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ? AND person_id = ? AND updated_at = ?`, [
        ...valuesOf(data),
        ...extraColumns.map((c) => extra[c]),
        toDbTime(token),
        userId ?? null,
        id,
        personId,
        toDbTime(expectedUpdatedAt),
      ]);
      if (result.affectedRows !== 1) throw stale();
      return token;
    },

    // Remove (active = false) or bring back (true): the same guard. Returns the new token.
    async setActive(personId, id, active, expectedUpdatedAt, userId, conn = db) {
      const token = nextToken(expectedUpdatedAt);
      const [result] = await conn.execute(`UPDATE ${table} SET is_active = ?, updated_at = ?, updated_by = ? WHERE id = ? AND person_id = ? AND updated_at = ?`, [
        active ? 1 : 0,
        toDbTime(token),
        userId ?? null,
        id,
        personId,
        toDbTime(expectedUpdatedAt),
      ]);
      if (result.affectedRows !== 1) throw stale();
      return token;
    },
  };
}
