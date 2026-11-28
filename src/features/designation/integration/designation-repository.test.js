import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as designationRepository from "@/features/designation/repositories/designationRepository";
import { db } from "@/lib/db/mysql";
import { scopeSql } from "@/lib/auth/scope";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const orgId = async () => Number((await one("SELECT id FROM organizations ORDER BY id LIMIT 1")).id);
const code = (prefix) => unique(prefix).slice(0, 28);
const ALL = { sql: "1 = 1", params: [] };
const scope = (patch) => ({ all: false, organizationIds: [], departmentIds: [], self: false, ...patch });

// Seniority levels (migration 0046): a rank far above the seed (10..70) and the other test files' ranges.
let nextRank = 40_000;
const newLevel = async (rank = ++nextRank, active = 1) => {
  const [result] = await db.execute("INSERT INTO seniority_levels (campus_id, name, level_rank, is_active) VALUES (?, ?, ?, ?)", [CAMPUS, unique("DG_LVL"), rank, active]);
  return Number(result.insertId);
};

// The repository's SQL against the real schema, and the rights migration 0024 granted.
describe("designationRepository on MySQL", () => {
  it("keeps a designation without a level in the list (the join is LEFT) and shows the level name and rank when it has one", async () => {
    const organizationId = await orgId();
    const none = await designationRepository.insertDesignation({ organizationId, code: code("DG_L0"), name: "No level", createdBy: null });
    const level = await newLevel();
    const withLevel = await designationRepository.insertDesignation({ organizationId, code: code("DG_L1"), name: "With level", seniorityLevelId: level, createdBy: null });
    const rows = await designationRepository.listDesignations(ALL, CAMPUS);
    expect(rows.find((r) => Number(r.id) === none)).toMatchObject({ seniority_level_id: null, seniority_level_name: null, seniority_level_rank: null });
    expect(rows.find((r) => Number(r.id) === withLevel)).toMatchObject({ seniority_level_id: level, seniority_level_rank: expect.any(Number) });
  });

  it("updates and clears the level", async () => {
    const organizationId = await orgId();
    const id = await designationRepository.insertDesignation({ organizationId, code: code("DG_L2"), name: "Level change", createdBy: null });
    const level = await newLevel();
    await designationRepository.updateDesignation(id, { name: "Level change", isActive: true, seniorityLevelId: level, updatedBy: null });
    expect(await designationRepository.getDesignation(id)).toMatchObject({ seniority_level_id: level });
    await designationRepository.updateDesignation(id, { name: "Level change", isActive: true, seniorityLevelId: null, updatedBy: null });
    expect((await designationRepository.getDesignation(id)).seniority_level_id).toBeNull();
  });

  it("listAtOrAboveRank returns the active designations at or above the rank, never one with no level or an inactive one (Review Focus 2)", async () => {
    const organizationId = await orgId();
    const high = await newLevel(50_000 + (Date.now() % 1000));
    const low = await newLevel(1_000 + (Date.now() % 900));
    const mk = (name, level, active = true) => designationRepository.insertDesignation({ organizationId, code: code("DG_R"), name, seniorityLevelId: level, createdBy: null }).then(async (id) => {
      if (!active) await designationRepository.updateDesignation(id, { name, isActive: false, seniorityLevelId: level, updatedBy: null });
      return id;
    });
    const senior = await mk("Senior", high);
    const junior = await mk("Junior", low);
    const noLevel = await mk("Unranked", null);
    const retired = await mk("Retired senior", high, false);
    const rank = Number((await one("SELECT level_rank FROM seniority_levels WHERE id = ?", [high])).level_rank);
    const ids = await designationRepository.listAtOrAboveRank(CAMPUS, rank);
    expect(ids).toContain(senior);
    expect(ids).not.toContain(junior);
    expect(ids).not.toContain(noLevel);
    expect(ids).not.toContain(retired);
    expect(await designationRepository.listAtOrAboveRank(CAMPUS + 1000, 1)).toEqual([]);
  });

  it("round-trips name and the active flag", async () => {
    const organizationId = await orgId();
    const id = await designationRepository.insertDesignation({ organizationId, code: code("DG_A"), name: "Title A", createdBy: null });
    expect(await designationRepository.getDesignation(id)).toMatchObject({ name: "Title A", is_active: 1, organization_id: organizationId });
    await designationRepository.updateDesignation(id, { name: "Title A2", isActive: false, updatedBy: null });
    expect(await designationRepository.getDesignation(id)).toMatchObject({ name: "Title A2", is_active: 0 });
  });

  it("the code is unique per organization (a duplicate is ER_DUP_ENTRY)", async () => {
    const organizationId = await orgId();
    const dup = code("DG_DUP");
    await designationRepository.insertDesignation({ organizationId, code: dup, name: "One", createdBy: null });
    await expect(designationRepository.insertDesignation({ organizationId, code: dup, name: "Two", createdBy: null })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("finds a designation by name within an organization", async () => {
    const organizationId = await orgId();
    const name = unique("Named");
    const id = await designationRepository.insertDesignation({ organizationId, code: code("DG_N"), name, createdBy: null });
    expect(Number((await designationRepository.findByName(organizationId, name)).id)).toBe(id);
    expect(await designationRepository.findByName(organizationId, `${name}-none`)).toBeNull();
  });

  it("lists the campus's designations, and a scope WHERE limits the list in SQL", async () => {
    const organizationId = await orgId();
    const id = await designationRepository.insertDesignation({ organizationId, code: code("DG_S"), name: "Scoped", createdBy: null });
    const rows = await designationRepository.listDesignations(ALL, CAMPUS);
    expect(rows.find((r) => Number(r.id) === id)).toMatchObject({ name: "Scoped" });
    expect(await designationRepository.listDesignations(scopeSql(scope({}), { organization: "g.organization_id" }), CAMPUS)).toEqual([]);
    const own = await designationRepository.listDesignations(scopeSql(scope({ organizationIds: [organizationId] }), { organization: "g.organization_id" }), CAMPUS);
    expect(own.some((r) => Number(r.id) === id)).toBe(true);
    expect(await designationRepository.listDesignations(ALL, CAMPUS + 1000)).toEqual([]);
  });

  it("lists the active organizations of the campus", async () => {
    expect((await designationRepository.listOrganizations(CAMPUS)).length).toBeGreaterThanOrEqual(1);
  });

  it("migration 0024 gave the Viewer Access + View and the administrators all four", async () => {
    const held = async (roleCode) => {
      const [rows] = await db.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'DESIGNATION.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };
    expect(await held("VIEWER")).toEqual(["DESIGNATION.ACCESS", "DESIGNATION.VIEW"]);
    expect(await held("ADMIN")).toEqual(["DESIGNATION.ACCESS", "DESIGNATION.ADD", "DESIGNATION.EDIT", "DESIGNATION.VIEW"]);
    expect(await held("SUPER_ADMIN")).toEqual(["DESIGNATION.ACCESS", "DESIGNATION.ADD", "DESIGNATION.EDIT", "DESIGNATION.VIEW"]);
  });
});
