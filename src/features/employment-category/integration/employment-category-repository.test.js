import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as repo from "@/features/employment-category/repositories/employmentCategoryRepository";
import { withTransaction } from "@/lib/db/transaction";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const data = (patch = {}) => ({ campusId: CAMPUS, createdBy: null, name: unique("Cat"), stage: "CONTRACT", termMonths: 12, maxTotalMonths: null, hasProbation: true, isPfEsiEligible: false, ...patch });

// The repository's SQL against the real schema (migrations 0043 and 0044).
describe("employmentCategoryRepository on MySQL", () => {
  it("round-trips every field and the active flag", async () => {
    const d = data();
    const id = await repo.insertRow(d);
    expect(await repo.getRow(id)).toMatchObject({ name: d.name, stage: "CONTRACT", term_months: 12, max_total_months: null, has_probation: 1, is_pf_esi_eligible: 0, is_active: 1 });
    await repo.updateRow(id, { ...d, name: `${d.name}2`, termMonths: 6, hasProbation: false, isActive: false, updatedBy: null });
    expect(await repo.getRow(id)).toMatchObject({ name: `${d.name}2`, term_months: 6, has_probation: 0, is_active: 0 });
  });

  it("finds a name ignoring case, spaces and punctuation", async () => {
    const d = data({ name: `${unique("Fixed")}.Term` });
    await repo.insertRow(d);
    expect(await repo.findByName(CAMPUS, d.name.replace(".", " "))).toBeTruthy();
    expect(await repo.findByName(CAMPUS, d.name.toLowerCase())).toBeTruthy();
    expect(await repo.findByName(CAMPUS, unique("Nothing"))).toBeNull();
  });

  it("lists active categories of the given stages only", async () => {
    const active = await repo.insertRow(data({ stage: "TRAINEE" }));
    const inactive = await repo.insertRow(data({ stage: "TRAINEE" }));
    await repo.updateRow(inactive, { ...data(), name: (await repo.getRow(inactive)).name, stage: "TRAINEE", isActive: false, updatedBy: null });
    const ids = (await repo.listActiveByStages(CAMPUS, ["TRAINEE"])).map((r) => Number(r.id));
    expect(ids).toContain(active);
    expect(ids).not.toContain(inactive);
    expect(await repo.listActiveByStages(CAMPUS, [])).toEqual([]);
  });

  it("counts the terms that use a category (none for a new one)", async () => {
    const id = await repo.insertRow(data());
    expect(await repo.countTerms(id)).toBe(0);
    expect(await repo.countTerms(id, { onlyActive: true })).toBe(0);
  });

  it("locks the row for the rest of the transaction (so a stage or term check cannot go stale)", async () => {
    const id = await repo.insertRow(data());
    await withTransaction(async (conn) => {
      expect(await repo.getRowForUpdate(id, conn)).toMatchObject({ id });
      await expect(db.execute("SELECT id FROM employment_categories WHERE id = ? FOR UPDATE NOWAIT", [id])).rejects.toMatchObject({ code: "ER_LOCK_NOWAIT" });
    });
    const [rows] = await db.execute("SELECT id FROM employment_categories WHERE id = ? FOR UPDATE NOWAIT", [id]); // free again after commit
    expect(rows).toHaveLength(1);
  });
});
