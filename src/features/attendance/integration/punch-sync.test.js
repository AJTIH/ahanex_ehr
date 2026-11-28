import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { createZkReader } from "@/lib/zk/zk-readonly";
import { punchSyncService } from "@/features/attendance/services/punchSyncService";
import { campusId, closePool, one } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

// The ZK database is stood in for by a table in the test database with the same column names as iclock_transaction.
const TABLE = "zk_standin_iclock";
const GONE = "zk_standin_gone";

let CAMPUS;
let ORG;
let reader;

const config = () => ({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME, // the integration run points DB_NAME at the throwaway database
  table: TABLE,
});

const addRow = (id, code, local, over = {}) =>
  db.execute(
    `INSERT INTO ${TABLE} (id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias, area_alias, upload_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, code, local, over.state ?? "0", over.verify ?? 18, over.sn ?? "SN-A", over.alias ?? "GATE", over.area ?? "MAIN", over.upload ?? "2026-11-25 13:50:30"],
  );
// Rows 1..total for a code nobody has (so they are UNMATCHED), in chunks of 1,000.
async function fillTable(total) {
  for (let start = 1; start <= total; start += 1000) {
    const values = [];
    for (let id = start; id < Math.min(start + 1000, total + 1); id += 1) values.push(`(${id}, 'NOBODY', '2026-11-25 09:00:00', '0', 18, 'SN-A', 'GATE', 'MAIN', '2026-11-25 09:00:05')`);
    await db.query(`INSERT INTO ${TABLE} (id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias, area_alias, upload_time) VALUES ${values.join(", ")}`);
  }
}
const count = async (sql, params = []) => Number((await one(sql, params)).n);
const punches = () => count("SELECT COUNT(*) AS n FROM attendance_punches WHERE campus_id = ?", [CAMPUS]);
const state = () => one("SELECT last_source_id, enabled FROM attendance_sync_state WHERE campus_id = ?", [CAMPUS]);
const run = (trigger = "SCHEDULE", r = reader) => punchSyncService.runOnce({ campusId: CAMPUS, reader: r, trigger, nowMs: Date.UTC(2026, 10, 25, 9, 0, 0) });
const newEmployee = async (employeeNo) => {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, `Punch Person ${employeeNo}`]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, employeeNo });
  return Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id);
};

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  await db.query(`DROP TABLE IF EXISTS ${TABLE}`);
  await db.query(`DROP TABLE IF EXISTS ${GONE}`);
  await db.query(
    `CREATE TABLE ${TABLE} (id INT PRIMARY KEY, emp_code VARCHAR(20), punch_time DATETIME(6), punch_state VARCHAR(5), verify_type INT, terminal_sn VARCHAR(50),
       terminal_alias VARCHAR(50), area_alias VARCHAR(120), upload_time DATETIME(6), KEY idx_upload (upload_time))`,
  );
  reader = createZkReader(config());
});
afterAll(async () => {
  await reader.close();
  await db.query(`DROP TABLE IF EXISTS ${TABLE}`);
  await db.query(`DROP TABLE IF EXISTS ${GONE}`);
  await closePool();
});

beforeEach(async () => {
  await db.query(`TRUNCATE TABLE ${TABLE}`);
  await db.execute("DELETE FROM attendance_punches WHERE campus_id = ?", [CAMPUS]);
  await db.execute("DELETE FROM attendance_terminals WHERE campus_id = ?", [CAMPUS]);
  await db.execute("DELETE FROM attendance_sync_runs WHERE campus_id = ?", [CAMPUS]);
  await db.execute("UPDATE attendance_sync_state SET last_source_id = NULL, enabled = 1, start_date = '2026-10-01', interval_minutes = 2 WHERE campus_id = ?", [CAMPUS]);
});

describe("punch sync against a stand-in ZK table", () => {
  it("reads the source without changing it: the stand-in table holds exactly the same rows after a run", async () => {
    await expect(reader.ping()).resolves.toBe(true);
    await addRow(1, "1001", "2026-11-25 13:50:27", { upload: "2026-11-25 13:50:30" });
    await run();
    expect(await count(`SELECT COUNT(*) AS n FROM ${TABLE}`)).toBe(1);
  });

  it("the first run starts on the start day: rows uploaded before it are not copied", async () => {
    for (const id of [1, 2, 3]) await addRow(id, "1001", "2026-09-30 09:00:00", { upload: "2026-09-30 09:00:05" });
    for (const id of [4, 5, 6]) await addRow(id, "1001", "2026-10-02 09:00:00", { upload: "2026-10-02 09:00:05" });
    const result = await run();
    expect(result).toMatchObject({ status: "OK", rowsRead: 3, rowsInserted: 3 });
    expect(await punches()).toBe(3);
    expect(Number((await state()).last_source_id)).toBe(6);
    expect(await count("SELECT COUNT(*) AS n FROM attendance_punches WHERE campus_id = ? AND source_id <= 3", [CAMPUS])).toBe(0);
  });

  it("a later run copies only the new rows, and the same row is never inserted twice", async () => {
    await addRow(1, "1001", "2026-11-25 09:00:00");
    await run();
    await addRow(2, "1001", "2026-11-25 17:00:00");
    const second = await run();
    expect(second).toMatchObject({ status: "OK", rowsRead: 1, rowsInserted: 1 });
    const third = await run();
    expect(third).toMatchObject({ status: "OK", rowsRead: 0, rowsInserted: 0 });
    expect(await punches()).toBe(2);
    // Even if the watermark is lost, the unique key keeps a row from being copied twice.
    await db.execute("UPDATE attendance_sync_state SET last_source_id = 0 WHERE campus_id = ?", [CAMPUS]);
    const replay = await run();
    expect(replay.status).toBe("OK");
    expect(replay.rowsInserted).toBe(0);
    expect(await punches()).toBe(2);
  });

  it("stores the time in UTC: 13:50 India time is 08:20 UTC", async () => {
    await addRow(1, "1001", "2026-11-25 13:50:27");
    await run();
    const row = await one("SELECT DATE_FORMAT(punched_at, '%Y-%m-%d %H:%i:%s') AS t, punch_state, verify_type, terminal_sn FROM attendance_punches WHERE campus_id = ? AND source_id = 1", [CAMPUS]);
    expect(row).toMatchObject({ t: "2026-11-25 08:20:27", punch_state: "0", terminal_sn: "SN-A" });
    expect(Number(row.verify_type)).toBe(18);
  });

  it("a code that is not an Emp No is UNMATCHED, and matches on a later run once the employee exists", async () => {
    const empNo = 88_000_000 + Math.floor(Math.random() * 999_999);
    await addRow(1, String(empNo), "2026-11-25 09:00:00");
    const first = await run();
    expect(first.rowsUnmatched).toBe(1);
    expect((await one("SELECT match_status, employment_id FROM attendance_punches WHERE campus_id = ? AND source_id = 1", [CAMPUS])).match_status).toBe("UNMATCHED");
    const employmentId = await newEmployee(empNo);
    const second = await run();
    expect(second.rowsMatched).toBeGreaterThanOrEqual(1);
    const row = await one("SELECT match_status, employment_id FROM attendance_punches WHERE campus_id = ? AND source_id = 1", [CAMPUS]);
    expect(row.match_status).toBe("MATCHED");
    expect(Number(row.employment_id)).toBe(employmentId);
  });

  it("a known Emp No is matched at once", async () => {
    const empNo = 87_000_000 + Math.floor(Math.random() * 999_999);
    const employmentId = await newEmployee(empNo);
    await addRow(1, String(empNo), "2026-11-25 09:00:00");
    const result = await run();
    expect(result.rowsMatched).toBe(1);
    expect(Number((await one("SELECT employment_id FROM attendance_punches WHERE campus_id = ? AND source_id = 1", [CAMPUS])).employment_id)).toBe(employmentId);
  });

  it("a device with a wrong clock is BAD_TIME: stored, never matched, and not counted as a device punch", async () => {
    const empNo = 86_000_000 + Math.floor(Math.random() * 999_999);
    await newEmployee(empNo);
    await addRow(1, String(empNo), "2000-02-01 01:01:20", { sn: "SN-BAD" });
    await addRow(2, String(empNo), "2099-01-01 00:00:00", { sn: "SN-BAD" });
    const result = await run();
    expect(result).toMatchObject({ status: "OK", rowsBadTime: 2, rowsMatched: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM attendance_punches WHERE campus_id = ? AND match_status = 'BAD_TIME' AND employment_id IS NULL", [CAMPUS])).toBe(2);
    expect(await count("SELECT COUNT(*) AS n FROM attendance_terminals WHERE campus_id = ? AND terminal_sn = 'SN-BAD'", [CAMPUS])).toBe(0);
    // a later run does not turn them into matches
    await run();
    expect(await count("SELECT COUNT(*) AS n FROM attendance_punches WHERE campus_id = ? AND match_status = 'BAD_TIME'", [CAMPUS])).toBe(2);
  });

  it("devices are recorded with their alias, area and count; a manual change of the flag survives later runs", async () => {
    await addRow(1, "1001", "2026-11-25 09:00:00", { sn: "SN-LIFT", alias: "3RD FLOOR", area: "LIFT" });
    await addRow(2, "1002", "2026-11-25 09:05:00", { sn: "SN-LIFT", alias: "3RD FLOOR", area: "LIFT" });
    await run();
    let device = await one("SELECT alias, area, punch_count, counts_for_attendance FROM attendance_terminals WHERE campus_id = ? AND terminal_sn = 'SN-LIFT'", [CAMPUS]);
    expect(device).toMatchObject({ alias: "3RD FLOOR", area: "LIFT" });
    expect(Number(device.punch_count)).toBe(2);
    expect(Number(device.counts_for_attendance)).toBe(1); // every device counts by default
    await db.execute("UPDATE attendance_terminals SET counts_for_attendance = 0 WHERE campus_id = ? AND terminal_sn = 'SN-LIFT'", [CAMPUS]);
    await addRow(3, "1003", "2026-11-25 10:00:00", { sn: "SN-LIFT", alias: "3RD FLOOR (renamed)", area: "LIFT" });
    await run();
    device = await one("SELECT alias, punch_count, counts_for_attendance FROM attendance_terminals WHERE campus_id = ? AND terminal_sn = 'SN-LIFT'", [CAMPUS]);
    expect(Number(device.counts_for_attendance)).toBe(0);
    expect(Number(device.punch_count)).toBe(3);
    expect(device.alias).toBe("3RD FLOOR (renamed)");
  });

  it("a source that cannot be read fails the run, changes nothing, and the next poll recovers", async () => {
    await addRow(1, "1001", "2026-11-25 09:00:00");
    await run();
    const before = await state();
    await addRow(2, "1001", "2026-11-25 17:00:00");
    await db.query(`RENAME TABLE ${TABLE} TO ${GONE}`);
    try {
      const failed = await run();
      expect(failed.status).toBe("FAILED");
    } finally {
      await db.query(`RENAME TABLE ${GONE} TO ${TABLE}`);
    }
    expect(Number((await state()).last_source_id)).toBe(Number(before.last_source_id));
    expect(await punches()).toBe(1);
    const failedRun = await one("SELECT status, error_message FROM attendance_sync_runs WHERE campus_id = ? AND status = 'FAILED' ORDER BY id DESC LIMIT 1", [CAMPUS]);
    expect(failedRun.error_message).toBe("The ZK database could not be read.");
    expect(failedRun.error_message).not.toMatch(new RegExp(`${TABLE}|${GONE}|${process.env.DB_USER}`));
    const recovered = await run();
    expect(recovered).toMatchObject({ status: "OK", rowsInserted: 1 });
    expect(await punches()).toBe(2);
  });

  it("more rows than one batch are read in the same run, in order", async () => {
    await fillTable(5001);
    const result = await run();
    expect(result).toMatchObject({ status: "OK", rowsRead: 5001, rowsInserted: 5001, rowsUnmatched: 5001 });
    expect(Number((await state()).last_source_id)).toBe(5001);
    const runRow = await one("SELECT from_source_id, to_source_id, rows_read FROM attendance_sync_runs WHERE campus_id = ? ORDER BY id DESC LIMIT 1", [CAMPUS]);
    expect(Number(runRow.to_source_id)).toBe(5001);
    expect(Number(runRow.rows_read)).toBe(5001);
  });

  it("when a later batch fails the earlier batch stays committed, with the watermark at its last id", async () => {
    await fillTable(5001);
    let calls = 0;
    const flaky = {
      ...reader,
      readAfter: async (lastId, limit) => {
        calls += 1;
        if (calls === 2) throw Object.assign(new Error("The ZK database could not be read."), { cause: new Error("connection lost") });
        return reader.readAfter(lastId, limit);
      },
    };
    const result = await run("SCHEDULE", flaky);
    expect(result.status).toBe("FAILED");
    expect(await punches()).toBe(5000);
    expect(Number((await state()).last_source_id)).toBe(5000);
    const recovered = await run();
    expect(recovered).toMatchObject({ status: "OK", rowsInserted: 1 });
    expect(await punches()).toBe(5001);
  });

  it("a switched-off sync copies nothing on the schedule, but does when run by hand", async () => {
    await addRow(1, "1001", "2026-11-25 09:00:00");
    await db.execute("UPDATE attendance_sync_state SET enabled = 0 WHERE campus_id = ?", [CAMPUS]);
    expect((await run("SCHEDULE")).status).toBe("SKIPPED");
    expect(await punches()).toBe(0);
    expect((await run("MANUAL")).status).toBe("OK");
    expect(await punches()).toBe(1);
  });
});
