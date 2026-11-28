import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/seniority-level/repositories/seniorityLevelRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

// Ranks far above the seed (10..70) and above the schema test's range, so nothing collides.
let nextRank = 30_000;
const data = (patch = {}) => ({ campusId: CAMPUS, createdBy: null, name: unique("Level"), levelRank: ++nextRank, ...patch });

// The repository's SQL against the real schema (migration 0046).
describe("seniorityLevelRepository on MySQL", () => {
  it("round-trips every field and the active flag", async () => {
    const d = data();
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({ name: d.name, level_rank: d.levelRank, is_active: 1 });
    await repo.updateRow(id, { ...d, name: `${d.name}2`, levelRank: d.levelRank + 500, isActive: false, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ name: `${d.name}2`, level_rank: d.levelRank + 500, is_active: 0 });
  });

  it("finds a name ignoring case, spaces and punctuation, and a rank exactly", async () => {
    const d = data({ name: unique("Deputy Manager") });
    const id = await repo.insertRow(d);
    expect(Number((await repo.findByName(CAMPUS, d.name.toLowerCase().replace(/ /g, "  "))).id)).toBe(Number(id));
    expect(await repo.findByName(CAMPUS, "No such level anywhere")).toBeNull();
    expect(Number((await repo.findByRank(CAMPUS, d.levelRank)).id)).toBe(Number(id));
    expect(await repo.findByRank(CAMPUS, 999)).toBeNull();
  });

  it("lists in rank order, and lists only the active levels for the active list", async () => {
    const low = await repo.insertRow(data());
    const high = await repo.insertRow(data());
    await repo.updateRow(low, { ...data(), name: (await repo.getRow(low)).name, levelRank: (await repo.getRow(low)).level_rank, isActive: false, updatedBy: null });
    const all = (await repo.listRows(CAMPUS)).map((r) => Number(r.id));
    expect(all.indexOf(Number(low))).toBeLessThan(all.indexOf(Number(high)));
    const ranks = (await repo.listRows(CAMPUS)).map((r) => r.level_rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    const active = (await repo.listActive(CAMPUS)).map((r) => Number(r.id));
    expect(active).toContain(Number(high));
    expect(active).not.toContain(Number(low));
  });

  it("counts the designations that use a level (none for a new one; only the active ones when asked)", async () => {
    const id = await repo.insertRow(data());
    expect(await repo.countDesignations(id)).toBe(0);
    const designation = await one("SELECT id, is_active FROM designations ORDER BY id LIMIT 1");
    await db.execute("UPDATE designations SET seniority_level_id = ? WHERE id = ?", [id, designation.id]);
    try {
      expect(await repo.countDesignations(id)).toBe(1);
      expect(await repo.countDesignations(id, { onlyActive: true })).toBe(Number(designation.is_active) ? 1 : 0);
    } finally {
      await db.execute("UPDATE designations SET seniority_level_id = NULL WHERE id = ?", [designation.id]);
    }
  });

  it("a shared lock (a designation being saved) makes a deactivation wait: FOR UPDATE NOWAIT fails until the transaction ends (Review Focus 1)", async () => {
    const id = await repo.insertRow(data());
    await withTransaction(async (conn) => {
      expect(await repo.getRowForShare(id, conn)).toMatchObject({ id });
      await expect(db.execute("SELECT id FROM seniority_levels WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
    const [rows] = await db.execute("SELECT id FROM seniority_levels WHERE id = ? FOR UPDATE NOWAIT", [id]);
    expect(rows).toHaveLength(1);
  });

  it("locks the row for the rest of the transaction (so a name or rank check cannot go stale)", async () => {
    const id = await repo.insertRow(data());
    await withTransaction(async (conn) => {
      expect(await repo.getRowForUpdate(id, conn)).toMatchObject({ id });
      await expect(db.execute("SELECT id FROM seniority_levels WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
    const [rows] = await db.execute("SELECT id FROM seniority_levels WHERE id = ? FOR UPDATE NOWAIT", [id]); // free again after commit
    expect(rows).toHaveLength(1);
  });
});
