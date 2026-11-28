import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { loadIndianMasters } from "../../../../scripts/hr-import/indian-masters-load-core.mjs";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let LEVEL; // { id, name }
beforeAll(async () => {
  CAMPUS = await campusId();
  const name = unique("Level");
  const [result] = await db.execute("INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [CAMPUS, name]);
  LEVEL = { id: Number(result.insertId), name };
});
afterAll(closePool);

async function run(rows, options = {}) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET time_zone = '+00:00'");
    return await loadIndianMasters(conn, rows, { apply: true, campusId: CAMPUS, ...options });
  } finally {
    conn.release();
  }
}
const row = (kind, name, patch = {}) => ({ kind, parent: kind === "course" ? LEVEL.name : "", name, action: "keep", ...patch });
const count = async (table, name) => Number((await one(`SELECT COUNT(*) n FROM ${table} WHERE name = ?`, [name])).n);

describe("loadIndianMasters", () => {
  it("adds new names to each master, a course under its education level, with no legacy id", async () => {
    const [course, spec, uni, board, council] = [unique("Course"), unique("Spec"), unique("Univ"), unique("Board"), unique("Council")];
    const { counts } = await run([row("course", course), row("specialization", spec), row("university", uni), row("board", board), row("registration council", council)]);
    for (const kind of ["course", "specialization", "university", "board", "registration council"]) expect(counts[kind]).toMatchObject({ inserted: 1, rejected: 0 });
    const saved = await one("SELECT education_level_id, legacy_id, is_active FROM courses WHERE name = ?", [course]);
    expect(saved).toMatchObject({ education_level_id: LEVEL.id, legacy_id: null, is_active: 1 });
    expect(await count("registration_councils", council)).toBe(1);
  });

  it("a second run adds nothing", async () => {
    const name = unique("Spec");
    await run([row("specialization", name)]);
    const { counts, report } = await run([row("specialization", name)]);
    expect(counts.specialization).toMatchObject({ inserted: 0, exists: 1 });
    expect(report[0].result).toBe("exists");
    expect(await count("specializations", name)).toBe(1);
  });

  it("a name that differs only by case, spacing or punctuation counts as existing", async () => {
    const base = unique("Board").replace(/_/g, " ");
    await run([row("board", base)]);
    const { counts } = await run([row("board", `  ${base.toLowerCase().replace(/ /g, "  ")}. `)]);
    expect(counts.board).toMatchObject({ inserted: 0, exists: 1 });
  });

  it("the same course name is allowed under a different education level, not twice under one", async () => {
    const [other] = await db.execute("INSERT INTO education_levels (campus_id, name) VALUES (?, ?)", [CAMPUS, unique("Level")]);
    const otherName = (await one("SELECT name FROM education_levels WHERE id = ?", [other.insertId])).name;
    const name = unique("Course");
    await run([row("course", name)]);
    const { counts } = await run([row("course", name), row("course", name, { parent: otherName })]);
    expect(counts.course).toMatchObject({ inserted: 1, exists: 1 });
  });

  it("rows whose action is not keep are left out", async () => {
    const name = unique("Univ");
    const { counts } = await run([row("university", name, { action: "skip" })]);
    expect(counts.university).toMatchObject({ skipped: 1, inserted: 0 });
    expect(await count("universities", name)).toBe(0);
  });

  it("a course with an unknown education level is rejected and the other rows still load", async () => {
    const good = unique("Course");
    const { counts, report } = await run([row("course", unique("Course"), { parent: "No such level" }), row("course", good)]);
    expect(counts.course).toMatchObject({ inserted: 1, rejected: 1 });
    expect(report.find((r) => r.result === "rejected").reason).toBe("no_parent");
    expect(await count("courses", good)).toBe(1);
  });

  it("a dry run writes nothing and still reports what it would add", async () => {
    const name = unique("Council");
    const { counts, report } = await run([row("registration council", name)], { apply: false });
    expect(counts["registration council"].inserted).toBe(1);
    expect(report[0].result).toBe("would insert");
    expect(await count("registration_councils", name)).toBe(0);
  });

  it("writes one audit event per master with counts and no names", async () => {
    const name = unique("Board");
    await run([row("board", name)]);
    const audit = await one("SELECT summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_type = 'boards' ORDER BY id DESC LIMIT 1");
    const text = `${audit.summary} ${JSON.stringify(audit.new_values)}`;
    expect(text).not.toContain(name);
    expect(text).toMatch(/\d+ added/);
  });
});
