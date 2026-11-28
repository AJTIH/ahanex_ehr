import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { toCsv } from "@/features/hr-master/import/csv";
import { REVIEW_COLUMNS } from "@/features/hr-master/import/review";
import { campusId, closePool } from "../../../../test-support/integration-db.js";

// The load CLI (scripts/hr-import/load.mjs) against the throwaway test database, reading review CSVs from a temporary folder.
// Legacy ids 9xxxxxxxx never clash with real data.
const BASE = 900_000_000 + Math.floor(Math.random() * 90_000_000);
const ID = (n) => BASE + n;
let CAMPUS;
let dir;

const row = (n, proposed, action, parent = "", extra = "") => ({ legacy_id: ID(n), parent_legacy_id: parent === "" ? "" : ID(parent), original: proposed.toUpperCase(), proposed, extra, issues: "", used_by: 1, action, note: "" });
const write = (key, rows) => fs.writeFileSync(path.join(dir, `${key}.review.csv`), toCsv(rows, REVIEW_COLUMNS), "utf8");
const run = (...flags) => spawnSync(process.execPath, ["scripts/hr-import/load.mjs", "--dir", dir, ...flags], { env: process.env, encoding: "utf8" });
const count = async (table) => Number((await db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE legacy_id >= ${BASE} AND legacy_id < ${BASE + 1000}`))[0][0].n);

beforeAll(async () => {
  CAMPUS = await campusId();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-import-"));
  write("nationalities", [row(1, "Testland", "keep")]);
  write("states", [row(1, "Teststate", "keep", 1), row(2, "Unused state", "review", 1)]);
  write("districts", [row(1, "Testdistrict", "keep", 1)]);
  write("localities", [
    row(1, "Edanad", "keep", 1, "682001"),
    row(2, "Edanad", "keep", 1), // the same name under the same district: one row, one reject
    row(3, "Dropped place", "drop", 1),
    row(4, "Orphan place", "keep", 2), // its district is not in the file
    row(5, "Bad pin place", "keep", 1, "012345"),
  ]);
  write("religions", [row(1, "Testfaith", "keep"), row(2, "Testfaith two", "merge:1"), row(3, "Unused faith", "review")]);
});
afterAll(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  await closePool();
});

describe("scripts/hr-import/load.mjs on MySQL", () => {
  it("a dry run changes nothing", async () => {
    const result = run("--all", "--dry-run");
    expect(result.status, result.stderr).toBe(0);
    expect(await count("localities")).toBe(0);
    expect(await count("religions")).toBe(0);
  });

  it("--apply loads the kept rows, parents first, and skips drop, review and merge rows", async () => {
    const result = run("--all", "--apply");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain("DOES NOT BALANCE");
    expect(await count("nationalities")).toBe(1);
    expect(await count("states")).toBe(1);
    expect(await count("districts")).toBe(1);
    expect(await count("religions")).toBe(1);
    // Edanad once (the duplicate is rejected), the bad-PIN place without its PIN; no dropped or orphan place.
    const [places] = await db.query("SELECT name, pincode FROM localities WHERE legacy_id >= ? AND legacy_id < ? ORDER BY legacy_id", [BASE, BASE + 1000]);
    expect(places).toEqual([{ name: "Edanad", pincode: "682001" }, { name: "Bad pin place", pincode: null }]);
    const reportLines = fs.readFileSync(path.join(dir, "localities.load-report.csv"), "utf8");
    expect(reportLines).toContain("duplicate_after_clean");
    expect(reportLines).toContain("parent_not_loaded");
  });

  it("writes one audit event per master", async () => {
    const [[audit]] = await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'IMPORT' AND entity_type = 'religions' AND campus_id = ?", [CAMPUS]);
    expect(Number(audit.n)).toBeGreaterThanOrEqual(1);
  });

  it("a second --apply inserts and updates nothing (repeatable)", async () => {
    const before = { localities: await count("localities"), religions: await count("religions") };
    const result = run("--all", "--apply");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/localities: in 5 = 0 inserted \+ 0 updated/);
    expect(await count("localities")).toBe(before.localities);
    expect(await count("religions")).toBe(before.religions);
  });
});
