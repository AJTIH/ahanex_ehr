import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const insert = (name, rank) => db.execute("INSERT INTO seniority_levels (campus_id, name, level_rank) VALUES (?, ?, ?)", [CAMPUS, name, rank]);
// A rank no other test uses: the seed holds 10..70 and the unique key is per campus.
let nextRank = 20_000;
const freeRank = () => ++nextRank;

// Migration 0046 against a real MySQL.
describe("migration 0046 — seniority levels, designation link and rights", () => {
  it("has the seven starting levels for the campus, in rank order", async () => {
    const [rows] = await db.query("SELECT name, level_rank FROM seniority_levels WHERE campus_id = ? AND level_rank <= 70 ORDER BY level_rank LIMIT 7", [CAMPUS]);
    expect(rows.map((r) => [r.name, r.level_rank])).toEqual([
      ["Staff", 10], ["Senior staff", 20], ["Supervisor", 30], ["Assistant Manager", 40], ["Manager", 50], ["Senior Manager", 60], ["Head", 70],
    ]);
  });

  it("refuses two levels with the same rank in a campus", async () => {
    const rank = freeRank();
    await insert(unique("Rank a"), rank);
    await expect(insert(unique("Rank b"), rank)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses the same name twice in a campus, ignoring case", async () => {
    const name = unique("Dup");
    await insert(name, freeRank());
    await expect(insert(name.toLowerCase(), freeRank())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses a rank of 0", async () => {
    await expect(insert(unique("Zero"), 0)).rejects.toBeTruthy();
  });

  it("lets a designation have no level, and refuses a level that does not exist", async () => {
    const designation = await one("SELECT id FROM designations ORDER BY id LIMIT 1");
    expect(designation).toBeTruthy();
    const noLevel = await one("SELECT seniority_level_id FROM designations WHERE id = ?", [designation.id]);
    expect(noLevel).toHaveProperty("seniority_level_id");
    await expect(db.execute("UPDATE designations SET seniority_level_id = ? WHERE id = ?", [999_999_999, designation.id])).rejects.toBeTruthy();
    await expect(db.execute("UPDATE designations SET seniority_level_id = NULL WHERE id = ?", [designation.id])).resolves.toBeTruthy();
  });

  it("creates the four rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const like = "p.code LIKE 'HR.SENIORITY.%'";
    const [[all]] = await db.query(`SELECT COUNT(*) AS n FROM permissions p WHERE ${like}`);
    expect(Number(all.n)).toBe(4);
    for (const code of ["ADMIN", "SUPER_ADMIN"]) {
      const [[held]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId(code)]);
      expect(Number(held.n), code).toBe(4);
    }
    const [[viewer]] = await db.query(`SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND ${like}`, [await roleId("VIEWER")]);
    expect(Number(viewer.n)).toBe(0);
  });
});
