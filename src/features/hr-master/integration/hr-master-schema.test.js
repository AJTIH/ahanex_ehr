import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { HR_MASTERS } from "@/features/hr-master/constants/hr-masters";
import { campusId, closePool, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const exists = async (table) => {
  const [rows] = await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?", [table]);
  return rows.length === 1;
};
const insert = (table, parentColumn, parentId, name, extraSql = "", extraValues = []) =>
  db.execute(`INSERT INTO ${table} (campus_id, ${parentColumn ? `${parentColumn}, ` : ""}name${extraSql ? `, ${extraSql}` : ""}) VALUES (?, ${parentColumn ? "?, " : ""}?${extraValues.length ? `, ${extraValues.map(() => "?").join(", ")}` : ""})`, [
    CAMPUS,
    ...(parentColumn ? [parentId] : []),
    name,
    ...extraValues,
  ]);

// The schema of migration 0042 against a real MySQL.
describe("migration 0042 — HR lookup masters", () => {
  it("creates all 18 tables", async () => {
    for (const master of Object.values(HR_MASTERS)) expect(await exists(master.table), master.table).toBe(true);
  });

  it("refuses the same name in a flat list, ignoring case and accents", async () => {
    const name = unique("Faith");
    await insert("religions", null, null, name);
    await expect(insert("religions", null, null, name.toLowerCase())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("allows the same name under two parents but not twice under one", async () => {
    const [nat] = await insert("nationalities", null, null, unique("Country"));
    const [stateA] = await insert("states", "nationality_id", nat.insertId, unique("StateA"));
    const [stateB] = await insert("states", "nationality_id", nat.insertId, unique("StateB"));
    const name = unique("District");
    await insert("districts", "state_id", stateA.insertId, name);
    await insert("districts", "state_id", stateB.insertId, name);
    await expect(insert("districts", "state_id", stateA.insertId, name.toLowerCase())).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); // spaces and punctuation are compared by the app, not by the key
  });

  it("stores a PIN code of exactly 6 characters and refuses a longer one", async () => {
    const [nat] = await insert("nationalities", null, null, unique("Country"));
    const [state] = await insert("states", "nationality_id", nat.insertId, unique("State"));
    const [district] = await insert("districts", "state_id", state.insertId, unique("District"));
    await insert("localities", "district_id", district.insertId, unique("Place"), "pincode", ["682001"]);
    await expect(insert("localities", "district_id", district.insertId, unique("Place"), "pincode", ["6820011"])).rejects.toBeTruthy();
  });

  it("refuses a child whose parent does not exist", async () => {
    await expect(insert("states", "nationality_id", 999999999, unique("State"))).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("keeps the legacy id unique so an import cannot load a row twice", async () => {
    const legacy = 900000000 + Math.floor(Math.random() * 1000000);
    await db.execute("INSERT INTO grades (campus_id, name, legacy_id) VALUES (?, ?, ?)", [CAMPUS, unique("Grade"), legacy]);
    await expect(db.execute("INSERT INTO grades (campus_id, name, legacy_id) VALUES (?, ?, ?)", [CAMPUS, unique("Grade"), legacy])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("creates the 72 permissions and gives them to ADMIN and SUPER_ADMIN only", async () => {
    const [[all]] = await db.query("SELECT COUNT(*) AS n FROM permissions WHERE code REGEXP '^HR[.](SALUTATION|BLOOD_GROUP|RELIGION|NATIONALITY|STATE|DISTRICT|LOCALITY|EDUCATION_LEVEL|QUALIFICATION|COURSE|SPECIALIZATION|BOARD|UNIVERSITY|REGISTRATION_COUNCIL|BANK|GRADE|DOCTOR_TYPE|STAFF_GROUP)[.](ACCESS|VIEW|ADD|EDIT)$'");
    expect(Number(all.n)).toBe(72);
    for (const code of ["ADMIN", "SUPER_ADMIN"]) {
      const [[held]] = await db.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code LIKE 'HR.RELIGION.%'", [await roleId(code)]);
      expect(Number(held.n), code).toBe(4);
    }
    const [[viewer]] = await db.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code LIKE 'HR.RELIGION.%'", [await roleId("VIEWER")]);
    expect(Number(viewer.n)).toBe(0);
  });
});
