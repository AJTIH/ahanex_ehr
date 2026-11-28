import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import * as accessRepository from "@/features/document/repositories/documentAccessRepository";
import * as stepUp from "@/features/document/repositories/docStepUpRepository";
import { closePool, createUserWithRole, unique } from "../../../../test-support/integration-db.js";

// Integration (real MySQL, the throwaway chams_test database): one-time codes are single use and grants are atomic.

afterAll(closePool);

let userId;
let sessionId;
const DOCUMENT_ID = 987654321; // no such document: the grants are written on a connection with foreign-key checks off

async function newSession(forUser) {
  const [result] = await db.execute(
    `INSERT INTO user_sessions (user_id, token_hash, idle_expires_at, absolute_expires_at)
     VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL 30 MINUTE), DATE_ADD(NOW(3), INTERVAL 12 HOUR))`,
    [forUser, unique("tok").toLowerCase().padEnd(64, "0").slice(0, 64)],
  );
  return Number(result.insertId);
}

async function withConnections(count, fn) {
  const connections = await Promise.all(Array.from({ length: count }, () => db.getConnection()));
  try {
    return await fn(connections);
  } finally {
    connections.forEach((connection) => connection.release());
  }
}

async function addGrant(mode, expiresAt) {
  return withConnections(1, async ([conn]) => {
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    try {
      return await accessRepository.insertGrant({ documentId: DOCUMENT_ID, userId, mode, expiresAt, grantedBy: userId }, conn);
    } finally {
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    }
  });
}

beforeAll(async () => {
  userId = await createUserWithRole({ roleCode: "VIEWER" });
  sessionId = await newSession(userId);
});

beforeEach(async () => {
  await db.execute("DELETE FROM document_access_grants WHERE user_id = ?", [userId]);
  await db.execute("DELETE FROM document_otp_challenges WHERE user_id = ?", [userId]);
});

describe("document access grants", () => {
  it("a ONCE grant can be consumed exactly once, even by two concurrent opens", async () => {
    await addGrant("ONCE", null);
    const results = await withConnections(2, (conns) => Promise.all(conns.map((conn) => accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId }, conn))));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId })).toBe(false);
  });

  it("an UNTIL grant works until it ends and is not used up by opening", async () => {
    await addGrant("UNTIL", new Date(Date.now() + 3600 * 1000));
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId })).toBe(true);
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId })).toBe(true);
  });

  it("an expired UNTIL grant is refused", async () => {
    await addGrant("UNTIL", new Date(Date.now() - 1000));
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId })).toBe(false);
  });

  it("a revoked grant is refused, and a grant for another user does not help", async () => {
    const id = await addGrant("UNTIL", new Date(Date.now() + 3600 * 1000));
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId: userId + 1000000 })).toBe(false);
    expect(await accessRepository.revokeGrant(id)).toBe(true);
    expect(await accessRepository.revokeGrant(id)).toBe(false);
    expect(await accessRepository.consumeGrant({ documentId: DOCUMENT_ID, userId })).toBe(false);
  });
});

describe("document one-time code challenges (migration 0035)", () => {
  it("a verified file code is consumed once, only for its own file and session", async () => {
    const id = await stepUp.insertChallenge({ userId, sessionId, purpose: "DOC_FILE", fileId: 900001, codeHash: "a".repeat(64), ttlSeconds: 300 });
    expect(await stepUp.consumeVerifiedFileCode({ sessionId, fileId: 900001 })).toBe(false); // typed correctly? not yet
    expect(await stepUp.markVerified(id)).toBe(true);
    expect(await stepUp.consumeVerifiedFileCode({ sessionId, fileId: 900002 })).toBe(false); // another file
    expect(await stepUp.consumeVerifiedFileCode({ sessionId: sessionId + 1000000, fileId: 900001 })).toBe(false); // another session
    const both = await withConnections(2, (conns) => Promise.all(conns.map((conn) => stepUp.consumeVerifiedFileCode({ sessionId, fileId: 900001 }, conn))));
    expect(both.filter(Boolean)).toHaveLength(1);
  });

  it("an unlock code is used once, and a file code never answers an unlock lookup", async () => {
    await stepUp.insertChallenge({ userId, sessionId, purpose: "DOC_FILE", fileId: 900003, codeHash: "c".repeat(64), ttlSeconds: 300 });
    expect(await stepUp.findLatest({ sessionId, purpose: "DOC_UNLOCK" })).toBeNull();
    const id = await stepUp.insertChallenge({ userId, sessionId, purpose: "DOC_UNLOCK", codeHash: "b".repeat(64), ttlSeconds: 300 });
    expect(Number((await stepUp.findLatest({ sessionId, purpose: "DOC_UNLOCK" })).is_live)).toBe(1);
    expect(await stepUp.markUsed(id)).toBe(true);
    expect(await stepUp.markUsed(id)).toBe(false);
  });

  it("an expired code is not live", async () => {
    await stepUp.insertChallenge({ userId, sessionId, purpose: "DOC_UNLOCK", codeHash: "d".repeat(64), ttlSeconds: -5 });
    expect(Number((await stepUp.findLatest({ sessionId, purpose: "DOC_UNLOCK" })).is_live)).toBe(0);
  });

  it("the unlock time comes from the database clock and can be cleared", async () => {
    await stepUp.setUnlockedUntil({ sessionId, minutes: 15 });
    const [[open]] = await db.execute("SELECT (doc_unlocked_until > NOW(3)) AS open FROM user_sessions WHERE id = ?", [sessionId]);
    expect(Number(open.open)).toBe(1);
    await stepUp.clearUnlocked(sessionId);
    const [[after]] = await db.execute("SELECT doc_unlocked_until FROM user_sessions WHERE id = ?", [sessionId]);
    expect(after.doc_unlocked_until).toBeNull();
  });
});
