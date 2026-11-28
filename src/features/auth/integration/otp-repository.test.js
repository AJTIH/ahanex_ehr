import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as otpRepository from "@/features/auth/repositories/otpRepository";
import * as userAdminRepository from "@/features/user/repositories/userAdminRepository";
import { closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

let userId;
let sessionId;

async function newSession(forUser) {
  const [result] = await db.execute(
    `INSERT INTO user_sessions (user_id, token_hash, idle_expires_at, absolute_expires_at)
     VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL 30 MINUTE), DATE_ADD(NOW(3), INTERVAL 12 HOUR))`,
    [forUser, unique("tok").toLowerCase().padEnd(64, "0").slice(0, 64)],
  );
  return Number(result.insertId);
}

beforeAll(async () => {
  userId = await createUserWithRole({ roleCode: "VIEWER" });
  sessionId = await newSession(userId);
});

describe("users.mobile and users.otp_enabled (migration 0015)", () => {
  it("existing and new users default to no number and OTP off", async () => {
    expect(await one("SELECT mobile, otp_enabled FROM users WHERE id = ?", [userId])).toMatchObject({ mobile: null, otp_enabled: 0 });
  });

  it("insertUser stores the number and the switch; getUserDetail reads them back", async () => {
    const id = await userAdminRepository.insertUser({
      username: unique("otp_user").toLowerCase(),
      email: null,
      mobile: "9876543210",
      displayName: "Otp User",
      passwordHash: "x",
      otpEnabled: true,
      createdBy: null,
    });
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ mobile: "9876543210", otp_enabled: 1 });
  });

  it("updateProfile changes the number and switch only when they are given", async () => {
    const id = await userAdminRepository.insertUser({ username: unique("otp_upd").toLowerCase(), displayName: "U", passwordHash: "x", mobile: "9876543210", otpEnabled: true, createdBy: null });
    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null }, null);
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ display_name: "Renamed", mobile: "9876543210", otp_enabled: 1 });

    await userAdminRepository.updateProfile(id, { displayName: "Renamed", email: null, mobile: null, otpEnabled: false }, null);
    expect(await userAdminRepository.getUserDetail(id)).toMatchObject({ mobile: null, otp_enabled: 0 });
  });

  it("listUsers exposes otp_enabled for the list screen", async () => {
    const rows = await userAdminRepository.listUsers();
    expect(rows[0]).toHaveProperty("otp_enabled");
  });
});

describe("otpRepository", () => {
  it("findMobileAndFlag returns the stored number and switch", async () => {
    await db.execute("UPDATE users SET mobile = '9123456780', otp_enabled = 1 WHERE id = ?", [userId]);
    expect(await otpRepository.findMobileAndFlag(userId)).toMatchObject({ mobile: "9123456780", otp_enabled: 1 });
  });

  it("stores a challenge and finds it as the latest for the session", async () => {
    const id = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "a".repeat(64), ttlSeconds: 300 });
    const latest = await otpRepository.findLatest(sessionId);
    expect(latest).toMatchObject({ id, code_hash: "a".repeat(64), attempts: 0, used_at: null, is_live: 1 });
    expect(Number(latest.age_seconds)).toBeLessThan(5);
  });

  it("a challenge past its expiry is not live", async () => {
    const id = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "b".repeat(64), ttlSeconds: -1 });
    expect(await otpRepository.findLatest(sessionId)).toMatchObject({ id, is_live: 0 });
  });

  it("countAttempt increments and markUsed works exactly once", async () => {
    const id = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "c".repeat(64), ttlSeconds: 300 });
    await otpRepository.countAttempt(id);
    await otpRepository.countAttempt(id);
    expect((await otpRepository.findLatest(sessionId)).attempts).toBe(2);
    expect(await otpRepository.markUsed(id)).toBe(true);
    expect(await otpRepository.markUsed(id)).toBe(false);
    expect((await otpRepository.findLatest(sessionId)).used_at).not.toBeNull();
  });

  it("invalidateOpen retires every unused code for the session only", async () => {
    const other = await newSession(userId);
    const mine = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "d".repeat(64), ttlSeconds: 300 });
    const theirs = await otpRepository.insertChallenge({ userId, sessionId: other, codeHash: "e".repeat(64), ttlSeconds: 300 });
    await otpRepository.invalidateOpen(sessionId);
    expect(await one("SELECT used_at FROM user_otp_challenges WHERE id = ?", [mine])).not.toMatchObject({ used_at: null });
    expect(await one("SELECT used_at FROM user_otp_challenges WHERE id = ?", [theirs])).toMatchObject({ used_at: null });
  });

  it("deleteChallenge removes an unsent code but never a used one", async () => {
    const unsent = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "f".repeat(64), ttlSeconds: 300 });
    await otpRepository.deleteChallenge(unsent);
    expect(await one("SELECT id FROM user_otp_challenges WHERE id = ?", [unsent])).toBeNull();

    const used = await otpRepository.insertChallenge({ userId, sessionId, codeHash: "9".repeat(64), ttlSeconds: 300 });
    await otpRepository.markUsed(used);
    await otpRepository.deleteChallenge(used);
    expect(await one("SELECT id FROM user_otp_challenges WHERE id = ?", [used])).not.toBeNull();
  });

  it("findLatest of a session with no challenge is null", async () => {
    const fresh = await newSession(userId);
    expect(await otpRepository.findLatest(fresh)).toBeNull();
  });
});
