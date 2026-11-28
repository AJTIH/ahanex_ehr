import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { nextEmployeeNo } from "../../../../test-support/employees.js";

// Migration 0083 (missed-punch regularisations and one-hour permissions) against a real MySQL.
let CAMPUS;
let ORG;
let CATEGORY;
let userId;
let a; // { employmentId, employeeId }
let b;
let sequence = 4_000_000_000 + Math.floor(Math.random() * 1_000_000);

async function newEmployment() {
  const person = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Request schema person")]))[0].insertId;
  const employmentId = Number((await db.execute("INSERT INTO employments (campus_id, person_id, emp_id, started_on) VALUES (?, ?, ?, '2025-01-01')", [CAMPUS, person, nextEmployeeNo() + 10_000_000_000]))[0].insertId);
  const employeeId = Number((await db.execute("INSERT INTO employees (campus_id, person_id, employment_id, employment_category_id, organization_id, employee_no, term_start, status) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', 'ACTIVE')", [CAMPUS, person, employmentId, CATEGORY, ORG, nextEmployeeNo()]))[0].insertId);
  return { employmentId, employeeId };
}

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  userId = Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'Schema', 'x', 'ACTIVE')", [unique("it_reqschema").toLowerCase()]))[0].insertId);
  a = await newEmployment();
  b = await newEmployment();
});
afterAll(closePool);

const regularization = (who, date, { status = "PENDING", missing = "OUT", claimedIn = null, claimedOut = "17:00:00", year = 2027, no = ++sequence } = {}) =>
  db.execute(
    `INSERT INTO attendance_regularizations (campus_id, request_no, request_year, employment_id, employee_id, organization_id, shift_date, missing, claimed_in, claimed_out, reason, status, approval_kind, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Forgot to punch out', ?, 'MISSED_PUNCH', 1, 1, ?)`,
    [CAMPUS, no, year, who.employmentId, who.employeeId, ORG, date, missing, claimedIn, claimedOut, status, userId],
  );
const permission = (who, date, { status = "PENDING", year = 2027, no = ++sequence } = {}) =>
  db.execute(
    `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, permission_date, shift_end, permitted_from, permitted_to, reason, status, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, '17:00:00', '16:00:00', '17:00:00', 'Family matter', ?, 1, 1, ?)`,
    [CAMPUS, no, year, who.employmentId, who.employeeId, ORG, date, status, userId],
  );

describe("migration 0083 - missed-punch regularisations", () => {
  it("stores a request as PENDING", async () => {
    const [result] = await regularization(a, "2027-03-03");
    expect(await one("SELECT status, approval_kind, missing FROM attendance_regularizations WHERE id = ?", [result.insertId])).toMatchObject({ status: "PENDING", approval_kind: "MISSED_PUNCH", missing: "OUT" });
  });

  it("refuses a second live request for one employment and day, and allows one for another person or another day", async () => {
    await regularization(a, "2027-03-04");
    await expect(regularization(a, "2027-03-04")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(regularization(a, "2027-03-04", { status: "APPROVED" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await regularization(b, "2027-03-04");
    await regularization(a, "2027-03-05");
  });

  it("a rejected, returned, withdrawn or cancelled request frees the day; an approved one does not", async () => {
    for (const [i, status] of ["REJECTED", "RETURNED", "WITHDRAWN", "CANCELLED"].entries()) {
      const date = `2027-04-0${i + 1}`;
      await regularization(a, date, { status });
      await regularization(a, date); // a new live one is allowed
    }
    await regularization(a, "2027-04-09", { status: "APPROVED" });
    await expect(regularization(a, "2027-04-09")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("allows the same number in another year but not twice in one year", async () => {
    const no = 4_500_000_000 + Math.floor(Math.random() * 1_000_000);
    await regularization(b, "2027-05-03", { no, year: 2027 });
    await regularization(b, "2027-05-04", { no, year: 2028 });
    await expect(regularization(b, "2027-05-05", { no, year: 2027 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("needs the time of each punch that was missed", async () => {
    await expect(regularization(b, "2027-06-01", { missing: "OUT", claimedOut: null })).rejects.toBeTruthy();
    await expect(regularization(b, "2027-06-02", { missing: "IN", claimedIn: null, claimedOut: null })).rejects.toBeTruthy();
    await expect(regularization(b, "2027-06-03", { missing: "BOTH", claimedIn: "09:00:00", claimedOut: null })).rejects.toBeTruthy();
    await regularization(b, "2027-06-04", { missing: "BOTH", claimedIn: "09:00:00", claimedOut: "17:00:00" });
    await regularization(b, "2027-06-05", { missing: "IN", claimedIn: "09:00:00", claimedOut: null });
  });
});

describe("migration 0083 - one-hour permissions", () => {
  it("stores a permission as PENDING with its permitted hour", async () => {
    const [result] = await permission(a, "2027-03-10");
    expect(await one("SELECT status, TIME_FORMAT(permitted_from, '%H:%i') AS f, TIME_FORMAT(permitted_to, '%H:%i') AS t FROM one_hour_permissions WHERE id = ?", [result.insertId])).toMatchObject({ status: "PENDING", f: "16:00", t: "17:00" });
  });

  it("refuses a second live permission for one employment and day; a withdrawn one frees it", async () => {
    await permission(a, "2027-03-11");
    await expect(permission(a, "2027-03-11")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await permission(b, "2027-03-11");
    await permission(a, "2027-03-12", { status: "WITHDRAWN" });
    await permission(a, "2027-03-12");
  });

  it("allows the same number in another year but not twice in one year", async () => {
    const no = 4_600_000_000 + Math.floor(Math.random() * 1_000_000);
    await permission(b, "2027-05-10", { no, year: 2027 });
    await permission(b, "2027-05-11", { no, year: 2028 });
    await expect(permission(b, "2027-05-12", { no, year: 2027 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
});

describe("migration 0083 - the monthly setting", () => {
  it("adds hr.regularize_month_max once, with 1 (and does not overwrite a value HR changed)", async () => {
    const rows = (await db.execute("SELECT setting_value AS v FROM app_settings WHERE setting_key = 'hr.regularize_month_max'"))[0];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].v)).toBeGreaterThanOrEqual(1);
  });
});
