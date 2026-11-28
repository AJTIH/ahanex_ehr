import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as sessionAdminRepository from "@/features/session/repositories/sessionAdminRepository";
import { closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

async function addSession(userId, { idleMinutes = 30, absoluteMinutes = 600, revoked = false, ip = "10.3.3.3", agent = "Vitest" } = {}) {
  const hash = `${"c".repeat(40)}${unique("S").replace(/\W/g, "").toLowerCase()}`.padEnd(64, "0").slice(0, 64);
  const [result] = await db.execute(
    `INSERT INTO user_sessions (user_id, token_hash, ip_address, user_agent, idle_expires_at, absolute_expires_at, revoked_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(3), INTERVAL ? MINUTE), DATE_ADD(NOW(3), INTERVAL ? MINUTE), ${revoked ? "NOW(3)" : "NULL"})`,
    [userId, hash, ip, agent, idleMinutes, absoluteMinutes],
  );
  return Number(result.insertId);
}

async function namedUser(prefix) {
  const id = await createUserWithRole({ roleCode: "VIEWER" });
  const username = `${prefix}${id}`.toLowerCase();
  await db.execute("UPDATE users SET username = ?, display_name = ? WHERE id = ?", [username, `Person ${username}`, id]);
  return { id, username };
}

const all = (search = "") => sessionAdminRepository.listLive({ search, limit: 200, offset: 0 });

describe("sessionAdminRepository (live sessions of everyone)", () => {
  it("lists a live session with its user, device and times, and no token", async () => {
    const user = await namedUser("live");
    const id = await addSession(user.id, { ip: "10.4.4.4", agent: "Firefox" });
    const row = (await all(user.username)).find((r) => Number(r.id) === id);
    expect(row).toMatchObject({ user_id: user.id, username: user.username, ip_address: "10.4.4.4", user_agent: "Firefox" });
    expect(Object.keys(row)).not.toContain("token_hash");
    expect(row.created_at).toBeInstanceOf(Date);
    expect(row.last_seen_at).toBeInstanceOf(Date);
  });

  it("leaves out a revoked session, an idle-expired one and an absolute-expired one", async () => {
    const user = await namedUser("gone");
    const live = await addSession(user.id);
    await addSession(user.id, { revoked: true });
    await addSession(user.id, { idleMinutes: -5 });
    await addSession(user.id, { absoluteMinutes: -5 });
    const rows = await all(user.username);
    expect(rows.map((r) => Number(r.id))).toEqual([live]);
    expect(await sessionAdminRepository.countLive({ search: user.username })).toBe(1);
  });

  it("searches by user name or code, case-insensitively, and treats % and _ as literal characters", async () => {
    const user = await namedUser("find");
    await addSession(user.id);
    expect((await all(user.username.toUpperCase())).length).toBeGreaterThan(0);
    expect((await all("Person find")).length).toBeGreaterThan(0);
    expect(await all("%")).toEqual([]);
    expect(await all("Person_find")).toEqual([]); // '_' is not "any character" (it would match "Person find")
    expect(await all("zzz'; DROP TABLE user_sessions; --")).toEqual([]);
    expect(await sessionAdminRepository.countLive({ search: "" })).toBeGreaterThan(0); // the table is intact
  });

  it("newest activity first, and pages with LIMIT / OFFSET", async () => {
    const user = await namedUser("page");
    const first = await addSession(user.id);
    const second = await addSession(user.id);
    await db.execute("UPDATE user_sessions SET last_seen_at = DATE_ADD(NOW(3), INTERVAL 1 MINUTE) WHERE id = ?", [first]);
    const rows = await all(user.username);
    expect(rows.map((r) => Number(r.id))).toEqual([first, second]);
    const page1 = await sessionAdminRepository.listLive({ search: user.username, limit: 1, offset: 0 });
    const page2 = await sessionAdminRepository.listLive({ search: user.username, limit: 1, offset: 1 });
    expect([Number(page1[0].id), Number(page2[0].id)]).toEqual([first, second]);
  });

  it("getLive finds a live session only", async () => {
    const user = await namedUser("one");
    const live = await addSession(user.id);
    const dead = await addSession(user.id, { revoked: true });
    expect(await sessionAdminRepository.getLive(live)).toMatchObject({ user_id: user.id, username: user.username });
    expect(await sessionAdminRepository.getLive(dead)).toBeNull();
    expect(await sessionAdminRepository.getLive(999_999_999)).toBeNull();
  });

  it("the count agrees with what the list returns", async () => {
    const user = await namedUser("count");
    await addSession(user.id);
    await addSession(user.id);
    expect(await sessionAdminRepository.countLive({ search: user.username })).toBe((await all(user.username)).length);
    expect(await one("SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ?", [user.id])).toEqual({ n: 2 });
  });
});
