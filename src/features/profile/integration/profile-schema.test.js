import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { campusId, closePool, roleId, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const newPerson = async () => {
  const [r] = await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique("Person")]);
  return Number(r.insertId);
};

const COLUMNS = {
  person_profiles: ["person_id", "date_of_birth", "gender", "marital_status", "spouse_or_guardian", "blood_group_id", "religion_id", "nationality_id", "phone", "secondary_phone", "is_doctor", "doctor_type_id", "grade_id", "notice_period_days", "remarks", "created_at", "updated_at", "created_by", "updated_by"],
  person_addresses: ["id", "person_id", "kind", "line1", "line2", "pincode", "state_id", "district_id", "locality_id", "created_at", "updated_at", "created_by", "updated_by"],
  person_languages: ["id", "person_id", "language_code", "other_name", "can_read", "can_write", "can_speak", "created_at", "updated_at", "created_by", "updated_by"],
  person_verifications: ["person_id", "required", "status", "remarks", "second_level_required", "second_level_status", "second_level_remarks", "created_at", "updated_at", "created_by", "updated_by"],
  person_profile_sections: ["person_id", "section", "updated_at", "updated_by"],
};

// Migration 0048 against a real MySQL.
describe("migration 0048 — person profiles, sections and rights", () => {
  it("creates every table with its columns", async () => {
    for (const [table, columns] of Object.entries(COLUMNS)) {
      const [rows] = await db.query("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]);
      const have = rows.map((r) => r.name);
      expect(have.sort(), table).toEqual([...columns].sort());
    }
  });

  it("refuses a profile for a person that does not exist", async () => {
    await expect(db.execute("INSERT INTO person_profiles (person_id) VALUES (?)", [999999999])).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
  });

  it("accepts an empty profile: date of birth and the rest may be NULL", async () => {
    const personId = await newPerson();
    await db.execute("INSERT INTO person_profiles (person_id, date_of_birth) VALUES (?, NULL)", [personId]);
    const [[row]] = await db.query("SELECT date_of_birth, gender, phone, blood_group_id FROM person_profiles WHERE person_id = ?", [personId]);
    expect(row).toEqual({ date_of_birth: null, gender: null, phone: null, blood_group_id: null });
  });

  it("allows one PERMANENT and one PRESENT address, and refuses a second of the same kind", async () => {
    const personId = await newPerson();
    const add = (kind) => db.execute("INSERT INTO person_addresses (person_id, kind, line1) VALUES (?, ?, 'House 1')", [personId, kind]);
    await add("PERMANENT");
    await add("PRESENT");
    await expect(add("PERMANENT")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("allows only the fixed languages, once per person", async () => {
    const personId = await newPerson();
    const add = (code) => db.execute("INSERT INTO person_languages (person_id, language_code) VALUES (?, ?)", [personId, code]);
    await expect(add("KLINGON")).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(add("MALAYALAM")).resolves.toBeTruthy();
    await expect(add("MALAYALAM")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("keeps one verification row per person", async () => {
    const personId = await newPerson();
    await db.execute("INSERT INTO person_verifications (person_id, required) VALUES (?, 1)", [personId]);
    await expect(db.execute("INSERT INTO person_verifications (person_id, required) VALUES (?, 1)", [personId])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });

  it("keeps one lock token per person and section, with no automatic updated_at", async () => {
    const personId = await newPerson();
    await db.execute("INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, 'PERSONAL', '2026-01-01 10:00:00.000')", [personId]);
    await expect(db.execute("INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, 'PERSONAL', '2026-01-02 10:00:00.000')", [personId])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await db.execute("INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, 'CONTACT', '2026-01-01 10:00:00.000')", [personId]);
    await db.execute("UPDATE person_profile_sections SET updated_by = 1 WHERE person_id = ? AND section = 'PERSONAL'", [personId]);
    const [[row]] = await db.query("SELECT DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s.%f') AS at FROM person_profile_sections WHERE person_id = ? AND section = 'PERSONAL'", [personId]);
    expect(row.at.startsWith("2026-01-01 10:00:00")).toBe(true);
    await expect(db.execute("INSERT INTO person_profile_sections (person_id, section, updated_at) VALUES (?, 'OTHER', NOW(3))", [personId])).rejects.toBeTruthy();
  });

  it("creates the three rights, held by ADMIN and SUPER_ADMIN and not by VIEWER", async () => {
    const [[all]] = await db.query("SELECT COUNT(*) AS n FROM permissions WHERE code IN ('HR.PROFILE.ACCESS', 'HR.PROFILE.VIEW', 'HR.PROFILE.EDIT')");
    expect(Number(all.n)).toBe(3);
    const held = (role) => db.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.code IN ('HR.PROFILE.ACCESS', 'HR.PROFILE.VIEW', 'HR.PROFILE.EDIT')", [role]); // exactly the three of migration 0048 (later migrations add HR.PROFILE.DOCUMENT)
    for (const code of ["ADMIN", "SUPER_ADMIN"]) {
      const [[row]] = await held(await roleId(code));
      expect(Number(row.n), code).toBe(3);
    }
    const [[viewer]] = await held(await roleId("VIEWER"));
    expect(Number(viewer.n)).toBe(0);
  });
});
