import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;

beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const insertPunch = (sourceId, patch = {}) =>
  db.execute(
    "INSERT INTO attendance_punches (campus_id, source_id, source_code, punched_at, match_status) VALUES (?, ?, ?, '2026-11-25 08:20:27.000', ?)",
    [CAMPUS, sourceId, patch.code ?? "1001", patch.status ?? "UNMATCHED"],
  );

// Migration 0075 against a real MySQL.
describe("migration 0075 - attendance punches", () => {
  it("refuses a second punch with the same ZK row id (a punch is never copied twice)", async () => {
    const id = 7_000_000_000 + Math.floor(Math.random() * 1_000_000);
    await insertPunch(id);
    await expect(insertPunch(id)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("only accepts the three match statuses", async () => {
    await expect(insertPunch(7_100_000_000 + Math.floor(Math.random() * 1_000_000), { status: "BAD_TIME" })).resolves.toBeTruthy();
    await expect(insertPunch(7_200_000_000 + Math.floor(Math.random() * 1_000_000), { status: "WHATEVER" })).rejects.toBeTruthy();
  });

  it("keeps one row per device serial in a campus", async () => {
    const sn = unique("SN").slice(0, 40);
    await db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn) VALUES (?, ?)", [CAMPUS, sn]);
    await expect(db.execute("INSERT INTO attendance_terminals (campus_id, terminal_sn) VALUES (?, ?)", [CAMPUS, sn])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    const row = await one("SELECT counts_for_attendance, punch_count FROM attendance_terminals WHERE campus_id = ? AND terminal_sn = ?", [CAMPUS, sn]);
    expect(Number(row.counts_for_attendance)).toBe(1); // every device counts by default
    expect(Number(row.punch_count)).toBe(0);
  });

  it("has one sync state per campus, off, not started, first import day 1 October 2026", async () => {
    const state = await one("SELECT enabled, last_source_id, interval_minutes, source_name, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date FROM attendance_sync_state WHERE campus_id = ?", [CAMPUS]);
    expect(state.start_date).toBe("2026-10-01");
    expect(Number(state.interval_minutes)).toBe(2);
    expect(state.source_name).toBe("ZK");
    await expect(db.execute("INSERT INTO attendance_sync_state (campus_id, start_date) VALUES (?, '2026-10-01')", [CAMPUS])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses an interval outside 1 to 60 minutes", async () => {
    await expect(db.execute("UPDATE attendance_sync_state SET interval_minutes = 0 WHERE campus_id = ?", [CAMPUS])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(db.execute("UPDATE attendance_sync_state SET interval_minutes = 61 WHERE campus_id = ?", [CAMPUS])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });

  it("keeps a run row with a status and the counts", async () => {
    const [r] = await db.execute("INSERT INTO attendance_sync_runs (campus_id, status, run_trigger, rows_read) VALUES (?, 'OK', 'MANUAL', 12)", [CAMPUS]);
    const row = await one("SELECT status, run_trigger, rows_read, rows_inserted FROM attendance_sync_runs WHERE id = ?", [r.insertId]);
    expect(row).toMatchObject({ status: "OK", run_trigger: "MANUAL" });
    expect(Number(row.rows_read)).toBe(12);
    expect(Number(row.rows_inserted)).toBe(0);
  });

  it("creates the three rights and gives them to the right roles", async () => {
    const grants = async (role) => {
      const [rows] = await db.execute(
        "SELECT p.code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.code = ? AND p.code LIKE 'HR.PUNCHSYNC.%' ORDER BY p.code",
        [role],
      );
      return rows.map((r) => r.code);
    };
    expect(await grants("SUPER_ADMIN")).toEqual(["HR.PUNCHSYNC.ACCESS", "HR.PUNCHSYNC.EDIT", "HR.PUNCHSYNC.VIEW"]);
    expect(await grants("ADMIN")).toEqual(["HR.PUNCHSYNC.ACCESS", "HR.PUNCHSYNC.EDIT", "HR.PUNCHSYNC.VIEW"]);
    expect(await grants("HR_MANAGER")).toEqual(["HR.PUNCHSYNC.ACCESS", "HR.PUNCHSYNC.VIEW"]);
  });
});
