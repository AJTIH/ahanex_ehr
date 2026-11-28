import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let ORG;
let PERMANENT;
let USER;
beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  PERMANENT = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? AND stage = 'PERMANENT' ORDER BY id LIMIT 1", [CAMPUS])).id);
  USER = Number((await one("SELECT id FROM users ORDER BY id LIMIT 1")).id);
});
afterAll(closePool);

// Numbers far above anything the sequences issue, so these rows never collide with other tests.
let counter = 0;
const next = () => 8_000_000_000 + Math.floor(Math.random() * 1_000_000) * 100 + ++counter;

// One person + employment + ACTIVE term; returns the term id.
async function term() {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  const [m] = await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2026-01-01')", [CAMPUS, p.insertId, next()]);
  const [e] = await db.execute(
    `INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start)
     VALUES (?, ?, ?, ?, ?, ?, '2026-01-01')`,
    [CAMPUS, p.insertId, m.insertId, PERMANENT, ORG, next()],
  );
  return e.insertId;
}
async function scheduled(employeeId, patch = {}) {
  const [result] = await db.execute(
    `INSERT INTO employee_scheduled_terms (campus_id, employee_id, action, category_id, term_start, status, approved_by, approved_at, result_employee_id, reason)
     VALUES (?, ?, 'RENEW', ?, '2027-01-01', ?, ?, UTC_TIMESTAMP(3), ?, ?)`,
    [CAMPUS, employeeId, PERMANENT, patch.status ?? "PENDING", USER, patch.resultEmployeeId ?? null, patch.reason ?? null],
  );
  return result.insertId;
}

// The schema of migration 0047 against a real MySQL.
describe("migration 0047 — HR automation", () => {
  it("allows only ONE pending scheduled renewal per term, but DONE + PENDING together", async () => {
    const id = await term();
    const next1 = await term();
    await scheduled(id, { status: "DONE", resultEmployeeId: next1 });
    await scheduled(id, { status: "CANCELLED", reason: "Term changed" });
    await scheduled(id);
    await expect(scheduled(id)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("refuses DONE without a result term, and FAILED / CANCELLED without a reason", async () => {
    const id = await term();
    await expect(scheduled(id, { status: "DONE" })).rejects.toBeTruthy();
    await expect(scheduled(id, { status: "CANCELLED" })).rejects.toBeTruthy();
    await expect(scheduled(id, { status: "FAILED" })).rejects.toBeTruthy();
    await expect(scheduled(id, { status: "FAILED", reason: "No category" })).resolves.toBeTruthy();
  });

  it("keeps one job run per job per day", async () => {
    const name = unique("job").slice(0, 60);
    await db.execute("INSERT INTO job_runs (job_name, run_date, status) VALUES (?, '2026-11-22', 'RUNNING')", [name]);
    await expect(db.execute("INSERT INTO job_runs (job_name, run_date, status) VALUES (?, '2026-11-22', 'RUNNING')", [name])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.execute("INSERT INTO job_runs (job_name, run_date, status) VALUES (?, '2026-11-23', 'OK')", [name])).resolves.toBeTruthy();
  });

  it("defaults employee_probations.auto_confirmed to 0", async () => {
    const id = await term();
    await db.execute("INSERT INTO employee_probations (employee_id, started_on, base_days) VALUES (?, '2026-01-01', 180)", [id]);
    const row = await one("SELECT auto_confirmed FROM employee_probations WHERE employee_id = ?", [id]);
    expect(Number(row.auto_confirmed)).toBe(0);
  });

  it("seeds the five HR automation settings with their defaults", async () => {
    const rows = await db.execute("SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'hr.%'");
    const settings = Object.fromEntries(rows[0].map((r) => [r.setting_key, r.setting_value]));
    expect(settings["hr.auto_renew_enabled"]).toBe("0");
    expect(settings["hr.probation_auto_confirm_enabled"]).toBe("0");
    expect(settings["hr.probation_auto_confirm_days"]).toBe("7");
    expect(settings["hr.auto_close_trainee_enabled"]).toBe("0");
    expect(settings["hr.worker_time"]).toBe("00:30");
  });
});
