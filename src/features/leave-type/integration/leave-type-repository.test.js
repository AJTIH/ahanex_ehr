import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/leave-type/repositories/leaveTypeRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let CATEGORY;
beforeAll(async () => {
  CAMPUS = await campusId();
  CATEGORY = Number((await one("SELECT id FROM employment_categories WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
});
afterAll(closePool);

// Codes are 10 characters at most: a short unique suffix per test run.
let counter = 0;
const code = () => `T${(Date.now() % 1_000_000).toString(36)}${++counter}`.toUpperCase().slice(0, 10);
const data = (patch = {}) => ({
  campusId: CAMPUS, createdBy: null, code: code(), name: unique("Leave"), isPaid: true, halfDayAllowed: false, countsForWeeklyOff: false, genderRestriction: "ANY", doctorsOnly: false, yearBasis: "COMMON_DATE", ...patch,
});
const entitlement = (patch = {}) => ({ employmentCategoryId: CATEGORY, daysPerYear: 12, creditMode: "MONTHLY", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: true, excludesEsi: false, note: null, ...patch });

// The repository's SQL against the real schema (migration 0052).
describe("leaveTypeRepository on MySQL", () => {
  it("round-trips every field, including gender restriction and doctors only", async () => {
    const d = data({ halfDayAllowed: true, countsForWeeklyOff: true, genderRestriction: "FEMALE", doctorsOnly: true });
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({ code: d.code, name: d.name, is_paid: 1, half_day_allowed: 1, counts_for_weekly_off: 1, gender_restriction: "FEMALE", doctors_only: 1, is_active: 1 });
    await repo.updateRow(id, { ...d, name: `${d.name}2`, isPaid: false, genderRestriction: "MALE", doctorsOnly: false, isActive: true, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ name: `${d.name}2`, is_paid: 0, gender_restriction: "MALE", doctors_only: 0 });
  });

  it("stores the year basis: COMMON_DATE when not given, SERVICE_YEAR when chosen, and an update changes it", async () => {
    const { yearBasis, ...withoutBasis } = data();
    const first = await repo.insertRow(withoutBasis);
    expect(await repo.getRow(first)).toMatchObject({ year_basis: "COMMON_DATE" });
    const d = data({ yearBasis: "SERVICE_YEAR" });
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({ year_basis: "SERVICE_YEAR" });
    await repo.updateRow(id, { ...d, yearBasis: "COMMON_DATE", isActive: true, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ year_basis: "COMMON_DATE" });
    await repo.updateRow(id, { ...d, yearBasis: "SERVICE_YEAR", isActive: true, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ year_basis: "SERVICE_YEAR" });
    // An update that leaves the year basis out keeps the stored value.
    await repo.updateRow(id, { ...d, name: `${d.name}2`, yearBasis: undefined, isActive: true, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ name: `${d.name}2`, year_basis: "SERVICE_YEAR" });
  });

  it("refuses the same code or name twice in a campus, ignoring case", async () => {
    const d = data();
    await repo.insertRow(d);
    await expect(repo.insertRow(data({ code: d.code.toLowerCase() }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(repo.insertRow(data({ name: d.name.toLowerCase() }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("finds a code exactly and a name ignoring case, spaces and punctuation", async () => {
    const d = data({ name: unique("Special Study") });
    const id = await repo.insertRow(d);
    expect(Number((await repo.findByCode(CAMPUS, d.code)).id)).toBe(Number(id));
    expect(await repo.findByCode(CAMPUS, "NOSUCHCODE")).toBeNull();
    expect(Number((await repo.findByName(CAMPUS, d.name.toLowerCase().replace(/ /g, "  "))).id)).toBe(Number(id));
  });

  it("deactivates and reactivates, and listActive hides the inactive one", async () => {
    const id = await repo.insertRow(data());
    await repo.setActive(id, false, null);
    expect(await repo.getRow(id)).toMatchObject({ is_active: 0 });
    expect((await repo.listActive(CAMPUS)).map((r) => Number(r.id))).not.toContain(Number(id));
    await repo.setActive(id, true, null);
    expect((await repo.listActive(CAMPUS)).map((r) => Number(r.id))).toContain(Number(id));
  });

  it("lists a bounded page with a count and a search", async () => {
    const d = data({ name: unique("Searchable") });
    await repo.insertRow(d);
    expect(await repo.countRows(CAMPUS)).toBeGreaterThanOrEqual(15);
    const found = await repo.listRows(CAMPUS, { search: d.code, limit: 5, offset: 0 });
    expect(found.map((r) => r.code)).toContain(d.code);
    expect((await repo.listRows(CAMPUS, { limit: 3, offset: 0 })).length).toBeLessThanOrEqual(3);
    expect(await repo.countRows(CAMPUS, { search: "zzz-no-such-leave-type" })).toBe(0);
  });

  it("stores one entitlement per leave type and category (upsert updates, never duplicates) and deletes it", async () => {
    const id = await repo.insertRow(data());
    await repo.upsertEntitlement(id, entitlement(), null);
    await repo.upsertEntitlement(id, entitlement({ daysPerYear: 7.5, creditMode: "PER_OCCASION", maxBalance: 24, note: "x" }), null);
    const rows = await repo.listEntitlements(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ employment_category_id: CATEGORY, days_per_year: "7.5", credit_mode: "PER_OCCASION", max_balance: "24.0", note: "x" });
    await expect(db.execute("INSERT INTO leave_entitlements (leave_type_id, employment_category_id, days_per_year) VALUES (?, ?, 1)", [id, CATEGORY])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await repo.deleteEntitlement(id, CATEGORY);
    expect(await repo.listEntitlements(id)).toHaveLength(0);
  });

  it("listActiveWithTokens returns the active types in code order with the same token getRow gives, and hides an inactive one", async () => {
    const a = data({ code: `ZA${code()}`.slice(0, 10) });
    const b = data({ code: `ZB${code()}`.slice(0, 10) });
    const idB = await repo.insertRow(b);
    const idA = await repo.insertRow(a);
    const off = await repo.insertRow(data());
    await repo.setActive(off, false, null);
    const rows = await repo.listActiveWithTokens(CAMPUS);
    const ids = rows.map((r) => Number(r.id));
    expect(ids).toContain(Number(idA));
    expect(ids).toContain(Number(idB));
    expect(ids).not.toContain(Number(off));
    expect(ids.indexOf(Number(idA))).toBeLessThan(ids.indexOf(Number(idB)));
    const codes = rows.map((r) => r.code);
    expect(codes).toEqual([...codes].sort());
    expect(rows.find((r) => Number(r.id) === Number(idA)).updated_token).toBe((await repo.getRow(idA)).updated_token);
  });

  it("listEntitlementsOfCategory returns only that category's rules, across leave types, with the leave type id, and nothing of another category", async () => {
    const first = await repo.insertRow(data());
    const second = await repo.insertRow(data());
    const third = await repo.insertRow(data());
    await repo.upsertEntitlement(first, entitlement({ daysPerYear: 12 }), null);
    await repo.upsertEntitlement(second, entitlement({ daysPerYear: 0, creditMode: "NONE", note: "LOP" }), null);
    const other = await one("SELECT id FROM employment_categories WHERE campus_id = ? AND id <> ? ORDER BY id LIMIT 1", [CAMPUS, CATEGORY]);
    if (other) await repo.upsertEntitlement(third, entitlement({ employmentCategoryId: Number(other.id), daysPerYear: 5 }), null);
    const rows = await repo.listEntitlementsOfCategory(CAMPUS, CATEGORY);
    const byType = new Map(rows.map((r) => [Number(r.leave_type_id), r]));
    expect(byType.get(Number(first))).toMatchObject({ employment_category_id: CATEGORY, days_per_year: "12.0", credit_mode: "MONTHLY" });
    expect(byType.get(Number(second))).toMatchObject({ credit_mode: "NONE", note: "LOP" });
    expect(byType.has(Number(third))).toBe(false);
    expect(rows.every((r) => Number(r.employment_category_id) === Number(CATEGORY))).toBe(true);
    // Another campus sees none of them.
    expect((await repo.listEntitlementsOfCategory(CAMPUS + 100000, CATEGORY)).map((r) => Number(r.leave_type_id))).not.toContain(Number(first));
  });

  it("deactivating a type keeps its entitlements", async () => {
    const id = await repo.insertRow(data());
    await repo.upsertEntitlement(id, entitlement(), null);
    await repo.setActive(id, false, null);
    expect(await repo.listEntitlements(id)).toHaveLength(1);
  });

  it("bumpToken moves the token strictly forward and the locked read returns it", async () => {
    const id = await repo.insertRow(data());
    const first = (await repo.getRow(id)).updated_token;
    const next = await withTransaction((conn) => repo.bumpToken(id, null, conn));
    expect(Date.parse(next)).toBeGreaterThan(Date.parse(first));
    expect((await repo.getRow(id)).updated_token).toBe(next);
    await withTransaction(async (conn) => {
      expect((await repo.getRowForUpdate(id, conn)).updated_token).toBe(next);
      await expect(db.execute("SELECT id FROM leave_types WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
  });
});
