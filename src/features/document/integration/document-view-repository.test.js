import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db/mysql";
import * as viewRepository from "@/features/document/repositories/documentViewRepository";
import { closePool, createUserWithRole } from "../../../../test-support/integration-db.js";

// Integration (real MySQL, the throwaway chams_test database): the view log is written once per view and found by UUID.

afterAll(closePool);

let userId;
beforeAll(async () => {
  userId = await createUserWithRole({ roleCode: "VIEWER" });
});

async function insertWithoutFileForeignKey(row) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET FOREIGN_KEY_CHECKS = 0"); // the file row is not the subject of this test
    await viewRepository.insertView(row, conn);
  } finally {
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    conn.release();
  }
}

describe("document_view_log (migration 0038)", () => {
  it("stores a view and finds it again by its UUID with who, where and on what device", async () => {
    const viewUuid = randomUUID();
    await insertWithoutFileForeignKey({ viewUuid, fileId: 987654, userId, sessionId: 1, roleNames: "Viewer", ip: "10.1.1.1", location: "Internal network", device: "Chrome on Windows", userAgent: "ua" });
    const found = await viewRepository.findByUuid(viewUuid);
    expect(found).toMatchObject({ view_uuid: viewUuid, file_id: 987654, user_id: userId, role_names: "Viewer", ip: "10.1.1.1", location: "Internal network", device: "Chrome on Windows" });
  });

  it("a UUID can only be used once", async () => {
    const viewUuid = randomUUID();
    const row = { viewUuid, fileId: 987655, userId, sessionId: 1, roleNames: "", ip: "unknown", location: "Unknown location", device: "Unknown device", userAgent: "" };
    await insertWithoutFileForeignKey(row);
    await expect(insertWithoutFileForeignKey(row)).rejects.toThrow();
  });

  it("lists the role names of a user, bounded, and nothing for a user without roles", async () => {
    expect(await viewRepository.findRoleNames(userId)).toContain("Viewer");
    expect(await viewRepository.findRoleNames(userId + 1000000)).toEqual([]);
  });

  it("an unknown UUID finds nothing", async () => {
    expect(await viewRepository.findByUuid(randomUUID())).toBeNull();
  });
});
