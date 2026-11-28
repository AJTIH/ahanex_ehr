import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { closePool, one, unique } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";

afterAll(closePool);

const MIGRATIONS_DIR = path.resolve("database/migrations");

const hasColumn = async (table, name) =>
  Boolean(
    await one(
      "SELECT 1 AS yes FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
      [table, name],
    ),
  );

describe("campus -> organization -> department (test database after every migration + seed)", () => {
  it("organizations hold the campus; campuses no longer hold an organization", async () => {
    expect(await hasColumn("organizations", "campus_id")).toBe(true);
    expect(await hasColumn("campuses", "organization_id")).toBe(false);
  });

  it("organizations.campus_id is NOT NULL and points at a campus", async () => {
    const column = await one(
      "SELECT IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organizations' AND COLUMN_NAME = 'campus_id'",
    );
    expect(column.nullable).toBe("NO");
    const fk = await one(
      "SELECT REFERENCED_TABLE_NAME AS ref FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organizations' AND COLUMN_NAME = 'campus_id' AND REFERENCED_TABLE_NAME IS NOT NULL",
    );
    expect(fk.ref).toBe("campuses");
  });

  it("the seed creates one campus with the eight organizations, in the agreed order", async () => {
    const [campuses] = await db.query("SELECT code FROM campuses");
    expect(campuses.map((c) => c.code)).toContain("TMC"); // other tests may add scratch campuses; the eight organizations below are all TMC's
    const [orgs] = await db.query(
      "SELECT o.id, o.code, o.name, c.code AS campus FROM organizations o JOIN campuses c ON c.id = o.campus_id ORDER BY o.id",
    );
    expect(orgs.map((o) => [Number(o.id), o.code, o.name])).toEqual([
      [1, "TMH", "Travancore Medicity Hospital"],
      [2, "TDC", "Travancore Dental College"],
      [3, "TMEDC", "Travancore Medical College"],
      [4, "QSS", "Quilon Super Speciality"],
      [5, "TPC", "Travancore Poly Clinic"],
      [6, "TNC", "Travancore Nursing College"],
      [7, "TAHS", "Travancore Allied Health School"],
      [8, "TAHC", "Travancore Allied Health College"],
    ]);
    expect(new Set(orgs.map((o) => o.campus))).toEqual(new Set(["TMC"]));
  });

  it("departments belong to an organization (no campus_id); a code is unique inside one organization only", async () => {
    expect(await hasColumn("departments", "organization_id")).toBe(true);
    expect(await hasColumn("departments", "campus_id")).toBe(false);

    const code = unique("DEP");
    await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (1, ?, 'Nursing')", [code]);
    await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (2, ?, 'Nursing')", [code]); // another organization: fine
    await expect(db.execute("INSERT INTO departments (organization_id, code, name) VALUES (1, ?, 'Again')", [code])).rejects.toMatchObject({
      code: "ER_DUP_ENTRY",
    });
  });

  it("a department needs a real organization", async () => {
    await expect(db.execute("INSERT INTO departments (organization_id, code, name) VALUES (9999, ?, 'Nowhere')", [unique("DEP")])).rejects.toMatchObject({
      code: "ER_NO_REFERENCED_ROW_2",
    });
  });
});

// 0016 must carry an existing database across: the old organization keeps id 1 and becomes the hospital, the campus
// is linked to it, and an existing department is moved onto it. Proven on a scratch database stopped at 0015.
describe("0016 converts an existing database", () => {
  const SCRATCH = "chams_campus_org_test";

  afterAll(async () => {
    const conn = await connect();
    await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
  });

  it("keeps organization 1 as the hospital, links the campus and moves departments across", async () => {
    const conn = await connect();
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
      await conn.query(`CREATE DATABASE \`${SCRATCH}\``);
      await conn.query(`USE \`${SCRATCH}\``);
      const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
      const before = files.filter((f) => f < "0016");
      expect(files.filter((f) => f >= "0016")[0]).toBe("0016_campus_holds_organizations.sql");
      for (const file of before) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));

      // The state of every database before this change: organization -> campus -> department.
      await conn.query(`
        INSERT INTO organizations (code, name) VALUES ('TMC', 'Travancore Medicity');
        INSERT INTO campuses (organization_id, code, name) SELECT id, 'TMC', 'Travancore Medicity Campus' FROM organizations WHERE code = 'TMC';
        INSERT INTO departments (campus_id, code, name) SELECT id, 'NURS', 'Nursing' FROM campuses WHERE code = 'TMC';
      `);

      await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, "0016_campus_holds_organizations.sql"), "utf8"));

      const [[org]] = await conn.query("SELECT o.id, o.code, o.name, c.code AS campus FROM organizations o JOIN campuses c ON c.id = o.campus_id");
      expect(org).toMatchObject({ id: 1, code: "TMH", name: "Travancore Medicity Hospital", campus: "TMC" });
      const [[dept]] = await conn.query("SELECT d.code, d.organization_id FROM departments d");
      expect(dept).toMatchObject({ code: "NURS", organization_id: 1 });
      const [campusColumns] = await conn.query(
        "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'campuses'",
        [SCRATCH],
      );
      expect(campusColumns.map((c) => c.COLUMN_NAME)).not.toContain("organization_id");
    } finally {
      await conn.end();
    }
  });
});
