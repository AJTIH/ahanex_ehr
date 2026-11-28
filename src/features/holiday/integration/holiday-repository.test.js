import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/holiday/repositories/holidayRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let ORGS;
beforeAll(async () => {
  CAMPUS = await campusId();
  const [rows] = await db.query("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 3", [CAMPUS]);
  ORGS = rows.map((r) => Number(r.id));
});
afterAll(closePool);

// Far-away years so a run never meets real or other tests' holidays; one year per test.
const data = (patch = {}) => ({ campusId: CAMPUS, createdBy: null, holidayDate: "2090-05-01", name: unique("Holiday"), holidayType: "FESTIVAL", ...patch });

// The repository's SQL against the real schema (migrations 0052 and 0053).
describe("holidayRepository on MySQL", () => {
  it("round-trips the date as YYYY-MM-DD text, the type and the flag", async () => {
    const d = data({ holidayDate: "2091-02-28", holidayType: "NATIONAL" });
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({ holiday_date: "2091-02-28", name: d.name, holiday_type: "NATIONAL", is_active: 1 });
    await repo.updateRow(id, { ...d, holidayDate: "2091-03-01", name: `${d.name}2`, holidayType: "SPECIAL", isActive: false, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ holiday_date: "2091-03-01", name: `${d.name}2`, holiday_type: "SPECIAL", is_active: 0 });
  });

  it("refuses the same date and name twice in a campus, but allows another name on the same date or the same name on another date", async () => {
    const d = data({ holidayDate: "2092-01-01" });
    await repo.insertRow(d);
    await expect(repo.insertRow(data({ holidayDate: "2092-01-01", name: d.name }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(repo.insertRow(data({ holidayDate: "2092-01-01" }))).resolves.toBeTruthy();
    await expect(repo.insertRow(data({ holidayDate: "2092-01-02", name: d.name }))).resolves.toBeTruthy();
  });

  it("finds a duplicate by campus, date and name, optionally leaving one row out", async () => {
    const d = data({ holidayDate: "2093-01-01" });
    const id = await repo.insertRow(d);
    expect(Number((await repo.findDuplicate(CAMPUS, d.holidayDate, d.name)).id)).toBe(Number(id));
    expect(await repo.findDuplicate(CAMPUS, d.holidayDate, d.name, Number(id))).toBeNull();
    expect(await repo.findDuplicate(CAMPUS, "2093-01-02", d.name)).toBeNull();
    expect(await repo.findDuplicate(CAMPUS, d.holidayDate, "No such holiday")).toBeNull();
  });

  it("lists only the chosen year, in date order, with a matching count", async () => {
    const late = await repo.insertRow(data({ holidayDate: "2094-12-25", name: unique("B") }));
    const early = await repo.insertRow(data({ holidayDate: "2094-01-26", name: unique("A") }));
    const mid = await repo.insertRow(data({ holidayDate: "2094-08-15", name: unique("C") }));
    await repo.insertRow(data({ holidayDate: "2093-12-31" }));
    await repo.insertRow(data({ holidayDate: "2095-01-01" }));
    const rows = await repo.listRows(CAMPUS, { year: 2094, limit: 50, offset: 0 });
    // A database reused between runs may hold earlier rows of the same year: check this run's rows by id, the order and the year bounds.
    const mine = [early, mid, late].map(Number);
    expect(rows.map((r) => Number(r.id)).filter((id) => mine.includes(id))).toEqual(mine);
    expect(rows.every((r) => r.holiday_date.startsWith("2094-"))).toBe(true);
    expect(rows.map((r) => r.holiday_date)).toEqual([...rows.map((r) => r.holiday_date)].sort());
    expect(await repo.countRows(CAMPUS, { year: 2094 })).toBe(rows.length);
  });

  it("bounds the page with limit and offset", async () => {
    for (const day of ["01", "02", "03"]) await repo.insertRow(data({ holidayDate: `2096-06-${day}` }));
    const first = await repo.listRows(CAMPUS, { year: 2096, limit: 2, offset: 0 });
    const rest = await repo.listRows(CAMPUS, { year: 2096, limit: 2, offset: 2 });
    expect(first).toHaveLength(2);
    expect(rest.length).toBeGreaterThanOrEqual(1);
    expect(rest.length).toBeLessThanOrEqual(2);
    expect(rest.map((r) => Number(r.id))).not.toContain(Number(first[0].id));
  });

  it("deactivates and reactivates the row without deleting it", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2097-01-01" }));
    await repo.setActive(id, false, null);
    expect(await repo.getRow(id)).toMatchObject({ is_active: 0 });
    expect((await repo.listRows(CAMPUS, { year: 2097, limit: 10, offset: 0 })).map((r) => Number(r.id))).toContain(Number(id));
    await repo.setActive(id, true, null);
    expect(await repo.getRow(id)).toMatchObject({ is_active: 1 });
  });
});

// Holidays per institution (migration 0053). No rows = every institution.
describe("holidayRepository institutions on MySQL", () => {
  const idsOf = (rows) => rows.map((r) => Number(r.id));

  it("has at least two institutions in the campus to test with", () => {
    expect(ORGS.length).toBeGreaterThanOrEqual(2);
  });

  it("links institutions to a holiday once each: the primary key refuses a repeated pair", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2080-01-01" }));
    await repo.insertOrganizations(id, ORGS.slice(0, 2), null);
    expect(await repo.listOrganizationIds(id)).toEqual(ORGS.slice(0, 2));
    await expect(repo.insertOrganizations(id, [ORGS[0]], null)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("the foreign key refuses an unknown organization and an unknown holiday", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2080-01-02" }));
    await expect(repo.insertOrganizations(id, [999999999], null)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(repo.insertOrganizations(999999999, [ORGS[0]], null)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("removes some institutions and keeps the others", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2080-01-03" }));
    await repo.insertOrganizations(id, ORGS.slice(0, 2), null);
    await repo.deleteOrganizations(id, [ORGS[0]]);
    expect(await repo.listOrganizationIds(id)).toEqual([ORGS[1]]);
  });

  it("a holiday with no rows matches every institution filter, and one with a row matches only that institution", async () => {
    const everyone = await repo.insertRow(data({ holidayDate: "2081-05-01", name: unique("All") }));
    const first = await repo.insertRow(data({ holidayDate: "2081-05-02", name: unique("First") }));
    const second = await repo.insertRow(data({ holidayDate: "2081-05-03", name: unique("Second") }));
    const both = await repo.insertRow(data({ holidayDate: "2081-05-04", name: unique("Both") }));
    await repo.insertOrganizations(first, [ORGS[0]], null);
    await repo.insertOrganizations(second, [ORGS[1]], null);
    await repo.insertOrganizations(both, ORGS.slice(0, 2), null);

    const mine = [everyone, first, second, both].map(Number);
    const forOrg = async (organizationId) => idsOf(await repo.listRows(CAMPUS, { year: 2081, organizationId, limit: 50, offset: 0 })).filter((id) => mine.includes(id));
    expect(await forOrg(ORGS[0])).toEqual([everyone, first, both].map(Number));
    expect(await forOrg(ORGS[1])).toEqual([everyone, second, both].map(Number));
    expect(await forOrg(null)).toEqual(mine);
    // The count follows the same filter (the year may hold other tests' rows: it can only be at least this run's matches).
    expect(await repo.countRows(CAMPUS, { year: 2081, organizationId: ORGS[0] })).toBeGreaterThanOrEqual(3);
    expect(await repo.countRows(CAMPUS, { year: 2081, organizationId: ORGS[0] })).toBe((await repo.listRows(CAMPUS, { year: 2081, organizationId: ORGS[0], limit: 200, offset: 0 })).length);
  });

  it("reads the institution names of several holidays in one query", async () => {
    const a = await repo.insertRow(data({ holidayDate: "2082-01-01" }));
    const b = await repo.insertRow(data({ holidayDate: "2082-01-02" }));
    const none = await repo.insertRow(data({ holidayDate: "2082-01-03" }));
    await repo.insertOrganizations(a, ORGS.slice(0, 2), null);
    await repo.insertOrganizations(b, [ORGS[0]], null);
    const rows = await repo.listInstitutionNames([a, b, none].map(Number));
    expect(rows.filter((r) => Number(r.holiday_id) === Number(a)).map((r) => Number(r.organization_id)).sort()).toEqual([...ORGS.slice(0, 2)].sort());
    expect(rows.filter((r) => Number(r.holiday_id) === Number(b))).toHaveLength(1);
    expect(rows.some((r) => Number(r.holiday_id) === Number(none))).toBe(false);
    expect(rows.every((r) => typeof r.name === "string" && r.name.length > 0)).toBe(true);
    expect(await repo.listInstitutionNames([])).toEqual([]);
  });

  it("replacing the set is atomic: a failure in the same transaction leaves the old set", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2080-01-04" }));
    await repo.insertOrganizations(id, [ORGS[0]], null);
    await expect(
      withTransaction(async (conn) => {
        await repo.deleteOrganizations(id, [ORGS[0]], conn);
        await repo.insertOrganizations(id, [ORGS[1], 999999999], null, conn); // the second id is not an organization: the foreign key refuses
      }),
    ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    expect(await repo.listOrganizationIds(id)).toEqual([ORGS[0]]);
  });

  it("bumpToken moves the token strictly forward and the locked read returns it", async () => {
    const id = await repo.insertRow(data({ holidayDate: "2080-01-05" }));
    const first = (await repo.getRow(id)).updated_token;
    const next = await withTransaction((conn) => repo.bumpToken(id, null, conn));
    expect(Date.parse(next)).toBeGreaterThan(Date.parse(first));
    expect((await repo.getRow(id)).updated_token).toBe(next);
    await withTransaction(async (conn) => {
      expect((await repo.getRowForUpdate(id, conn)).updated_token).toBe(next);
      await expect(db.execute("SELECT id FROM holidays WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
  });
});

