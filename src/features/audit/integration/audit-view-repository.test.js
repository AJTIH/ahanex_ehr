import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as auditRepository from "@/repositories/auditRepository";
import { closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const MARK = unique("AUDVIEW");
let actorId;
let actorName;
const T0 = new Date("2026-03-10T10:00:00Z");
const at = (minutes) => new Date(T0.getTime() + minutes * 60_000);
// A window that holds only the rows of this file's data (March 2026), so other tests' events never interfere.
const WINDOW = { start: new Date("2026-03-10T00:00:00Z"), end: new Date("2026-03-11T00:00:00Z") };

async function insertAt(time, overrides = {}) {
  const [result] = await db.execute(
    `INSERT INTO audit_events (event_time, actor_user_id, event_type, entity_type, entity_id, summary, old_values, new_values, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      time,
      overrides.actorId === undefined ? actorId : overrides.actorId,
      overrides.eventType ?? "UPDATE",
      overrides.entityType ?? "users",
      overrides.entityId ?? 1,
      overrides.summary ?? `${MARK} update`,
      overrides.oldValues ? JSON.stringify(overrides.oldValues) : null,
      overrides.newValues ? JSON.stringify(overrides.newValues) : null,
      "10.9.8.7",
    ],
  );
  return Number(result.insertId);
}

beforeAll(async () => {
  actorId = await createUserWithRole({ roleCode: "VIEWER" });
  actorName = (await one("SELECT username FROM users WHERE id = ?", [actorId])).username;
  await insertAt(at(0), { summary: `${MARK} first`, eventType: "UPDATE", entityType: "users" });
  await insertAt(at(5), { summary: `${MARK} second`, eventType: "LOGIN_FAILED", entityType: "users", actorId: null });
  await insertAt(at(10), { summary: `${MARK} third 100% done`, eventType: "CREATE", entityType: "roles", oldValues: { a: 1 }, newValues: { a: 2 } });
  await insertAt(new Date("2026-03-09T23:00:00Z"), { summary: `${MARK} before the window` });
  await insertAt(new Date("2026-03-11T00:00:00Z"), { summary: `${MARK} on the exclusive end` });
});

const mine = (rows) => rows.filter((r) => r.summary.startsWith(MARK));
const search = (extra = {}, paging = { limit: 50, offset: 0 }) => auditRepository.searchEvents({ ...WINDOW, ...extra }, paging);

describe("auditRepository reading (audit screen)", () => {
  it("a window holds [start, end): the row before it and the row exactly on the end are left out", async () => {
    const rows = mine(await search());
    expect(rows.map((r) => r.summary.replace(`${MARK} `, ""))).toEqual(["third 100% done", "second", "first"]);
    expect(await auditRepository.countEvents({ ...WINDOW, q: MARK })).toBe(3);
  });

  it("newest first, with the actor's name, the record and whether values were stored", async () => {
    const rows = mine(await search());
    expect(rows[0]).toMatchObject({ event_type: "CREATE", entity_type: "roles", actor_username: actorName, has_values: 1 });
    expect(rows[2]).toMatchObject({ event_type: "UPDATE", has_values: 0, ip_address: "10.9.8.7" });
  });

  it("an event with no actor is still listed (system / failed sign-in)", async () => {
    const row = mine(await search({ eventType: "LOGIN_FAILED" }))[0];
    expect(row).toMatchObject({ actor_user_id: null, actor_username: null });
  });

  it("filters by event type, record type, actor and description, and counts match what is listed", async () => {
    expect(mine(await search({ eventType: "CREATE" }))).toHaveLength(1);
    expect(mine(await search({ entityType: "users" }))).toHaveLength(2);
    expect(mine(await search({ actor: actorName }))).toHaveLength(2);
    expect(mine(await search({ q: "second" }))).toHaveLength(1);
    expect(await auditRepository.countEvents({ ...WINDOW, entityType: "users", q: MARK })).toBe(2);
  });

  it("LIKE wildcards typed by a person are literal: '100%' finds only the row that contains it, '_' is not 'any character'", async () => {
    expect(mine(await search({ q: "100%" }))).toHaveLength(1);
    expect(mine(await search({ q: "100_" }))).toHaveLength(0);
    expect(mine(await search({ q: "%" }))).toHaveLength(1);
  });

  it("an injection attempt is only data", async () => {
    expect(await search({ q: "x' OR '1'='1", actor: "a'; DROP TABLE audit_events; --" })).toEqual([]);
    expect(await auditRepository.countEvents({ ...WINDOW, q: MARK })).toBe(3); // the table is intact
  });

  it("pages with LIMIT / OFFSET", async () => {
    const all = await search({ q: MARK });
    const first = await search({ q: MARK }, { limit: 2, offset: 0 });
    const rest = await search({ q: MARK }, { limit: 2, offset: 2 });
    expect([...first, ...rest].map((r) => r.id)).toEqual(all.map((r) => r.id));
    expect(first).toHaveLength(2);
    expect(rest).toHaveLength(1);
  });

  it("distinctTypes lists the event and record types that occur in the window", async () => {
    const { eventTypes, entityTypes } = await auditRepository.distinctTypes(WINDOW);
    expect(eventTypes).toEqual(expect.arrayContaining(["UPDATE", "LOGIN_FAILED", "CREATE"]));
    expect(entityTypes).toEqual(expect.arrayContaining(["users", "roles"]));
  });

  it("getEventValues returns the stored before / after values (or null when there are none)", async () => {
    const withValues = mine(await search({ eventType: "CREATE" }))[0];
    const row = await auditRepository.getEventValues(withValues.id);
    expect(row.old_values).toEqual({ a: 1 });
    expect(row.new_values).toEqual({ a: 2 });
    const without = mine(await search({ eventType: "UPDATE" }))[0];
    expect(await auditRepository.getEventValues(without.id)).toMatchObject({ old_values: null, new_values: null });
    expect(await auditRepository.getEventValues(999_999_999)).toBeNull();
  });

  it("a date-range index exists, so a window query does not scan the whole table", async () => {
    const index = await one(
      "SELECT 1 AS yes FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_events' AND INDEX_NAME = 'idx_audit_events_time' AND COLUMN_NAME = 'event_time'",
    );
    expect(index).toEqual({ yes: 1 });
  });

  it("the repository offers no way to change or delete an entry", () => {
    expect(Object.keys(auditRepository).sort()).toEqual(["countEvents", "distinctTypes", "getEventValues", "insertAuditEvent", "searchEvents"]);
  });
});
