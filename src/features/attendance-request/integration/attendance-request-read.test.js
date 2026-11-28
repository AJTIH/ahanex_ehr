import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

const { attendanceRequestReadService } = await import("@/features/attendance-request/services/attendanceRequestReadService");

// The read of the two requests for the attendance sheets, against a real MySQL (migration 0083): only the live (waiting or approved) rows of the people asked for, in the
// range asked for, with times as HH:MM.
let CAMPUS;
let ORG;
let a;
let b;
let userId;
let sequence = 5_000_000_000 + Math.floor(Math.random() * 1_000_000);

async function newPerson() {
  const [p] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Request read person")]);
  const term = await createTestEmployee({ campusId: CAMPUS, personId: p.insertId, organizationId: ORG, termStart: "2026-01-05" });
  return { term, employmentId: Number((await one("SELECT employment_id FROM employees WHERE id = ?", [term])).employment_id) };
}
const regularization = (who, date, status, { missing = "OUT", claimedIn = null, claimedOut = "17:00:00" } = {}) =>
  db.execute(
    `INSERT INTO attendance_regularizations (campus_id, request_no, request_year, employment_id, employee_id, organization_id, shift_date, missing, claimed_in, claimed_out, reason, status, approval_kind, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, ?, ?, ?, 'Forgot to punch out', ?, 'MISSED_PUNCH', 1, 1, ?)`,
    [CAMPUS, ++sequence, who.employmentId, who.term, ORG, date, missing, claimedIn, claimedOut, status, userId],
  );
const permission = (who, date, status) =>
  db.execute(
    `INSERT INTO one_hour_permissions (campus_id, permission_no, permission_year, employment_id, employee_id, organization_id, permission_date, shift_end, permitted_from, permitted_to, reason, status, nth_in_year, nth_in_month, applied_by)
     VALUES (?, ?, 2027, ?, ?, ?, ?, '17:00:00', '16:00:00', '17:00:00', 'Family matter', ?, 1, 1, ?)`,
    [CAMPUS, ++sequence, who.employmentId, who.term, ORG, date, status, userId],
  );

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  userId = Number((await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'Reader', 'x', 'ACTIVE')", [unique("it_reqread").toLowerCase()]))[0].insertId);
  a = await newPerson();
  b = await newPerson();
  await regularization(a, "2027-03-03", "APPROVED");
  await regularization(a, "2027-03-04", "PENDING", { missing: "BOTH", claimedIn: "09:05:00", claimedOut: "17:10:00" });
  await regularization(a, "2027-03-05", "REJECTED");
  await regularization(a, "2027-03-06", "WITHDRAWN");
  await regularization(a, "2027-04-02", "APPROVED"); // another month
  await regularization(b, "2027-03-03", "APPROVED");
  await permission(a, "2027-03-10", "APPROVED");
  await permission(a, "2027-03-11", "CANCELLED");
  await permission(b, "2027-03-12", "PENDING");
});
afterAll(closePool);

describe("attendanceRequestReadService on MySQL", () => {
  it("returns only the live requests of the month, with times as HH:MM, for each person", async () => {
    const result = await attendanceRequestReadService.listForMany([a.employmentId, b.employmentId], "2027-03-01", "2027-03-31");
    expect(result.get(a.employmentId).regularisations).toEqual([
      { date: "2027-03-03", status: "APPROVED", missing: "OUT", claimedIn: null, claimedOut: "17:00" },
      { date: "2027-03-04", status: "PENDING", missing: "BOTH", claimedIn: "09:05", claimedOut: "17:10" },
    ]);
    expect(result.get(a.employmentId).permissions).toEqual([{ date: "2027-03-10", status: "APPROVED", permittedFrom: "16:00", permittedTo: "17:00", minutes: 60 }]);
    expect(result.get(b.employmentId).regularisations.map((r) => r.date)).toEqual(["2027-03-03"]);
    expect(result.get(b.employmentId).permissions.map((r) => [r.date, r.status])).toEqual([["2027-03-12", "PENDING"]]);
  });

  it("a person who was not asked for is not read, and another month reads its own request", async () => {
    const only = await attendanceRequestReadService.listForMany([a.employmentId], "2027-03-01", "2027-03-31");
    expect(only.has(b.employmentId)).toBe(false);
    const april = await attendanceRequestReadService.listForMany([a.employmentId], "2027-04-01", "2027-04-30");
    expect(april.get(a.employmentId).regularisations.map((r) => r.date)).toEqual(["2027-04-02"]);
    expect(april.get(a.employmentId).permissions).toEqual([]);
  });
});
