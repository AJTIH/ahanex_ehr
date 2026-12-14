// Idempotent seed: organization/campus, permissions, roles, role_permissions and the first admin.
// Resolves IDs by unique code. Usage: npm run db:seed (after db:migrate).
import "dotenv/config";
import mysql from "mysql2/promise";
import { hash } from "@node-rs/argon2";
import { PERMISSIONS, SENSITIVE_PERMISSIONS, splitPermissionCode } from "../src/constants/permission-catalogue.js";
import { seedDocumentMasters } from "./seeds/document-masters.js";
import { seedClinicMasters } from "./seeds/clinic-masters.js";
import { seedAddressMasters } from "./seeds/address-masters.js";
import { seedProcedureMasters } from "./seeds/procedure-masters.js";
import { seedPrescriptionMasters } from "./seeds/prescription-masters.js";
import { seedSpecialityMasters } from "./seeds/speciality-masters.js";
import { seedInventoryMasters } from "./seeds/inventory-masters.js";
import { seedStores } from "./seeds/stores.js";
import { seedNumberingPrefixes } from "./seeds/numbering-prefixes.js";
import { seedConsultationDefaults } from "./seeds/consultation-defaults.js";
import { seedProfileCompletionFields } from "./seeds/profile-completion-fields.js";
import { seedEmploymentCategories } from "./seeds/employment-categories.js";
import { seedEarnTypes } from "./seeds/earn-types.js";
import { seedPayHeads } from "./seeds/pay-heads.js";
import { seedSeniorityLevels } from "./seeds/seniority-levels.js";
import { seedLeaveMasters } from "./seeds/leave-masters.js";
import { seedOffShifts } from "./seeds/off-shifts.js";
import { seedAttendanceSetup } from "./seeds/attendance-setup.js";

const env = process.env;
const conn = await mysql.createConnection({
  host: env.DB_HOST,
  port: Number(env.DB_PORT || 3306),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
});
// Stored instants are UTC (rule 10) whatever the MySQL server's own time zone is.
await conn.query("SET time_zone = '+00:00'");

// Every permission comes from the one catalogue (src/constants/permission-catalogue.js).
const PERMISSION_ROWS = PERMISSIONS.map(({ code, module, description }) => [code, module, description]);

// A role is a rule over permission codes. The Viewer reads (no audit, no BIS fetch) and opens the menus it can read.
// The Viewer reads exactly these. A new View right is NOT given to it automatically (audit, sessions, access review,
// BIS fetch and the sensitive rights stay with the administrators until someone decides otherwise).
const VIEWER_VIEW = ["DASHBOARD.VIEW", "USER.VIEW", "ROLE.VIEW", "DEPARTMENT.VIEW", "DESIGNATION.VIEW", "ORGANIZATION.VIEW", "CAMPUS_PROFILE.VIEW", "BUILDING.VIEW", "FLOOR.VIEW", "ROOM.VIEW", "DOC.DOCUMENT.VIEW", "DOC.CATEGORY.VIEW", "DOC.ENTITY.VIEW", "DOC.STREAM.VIEW", "DOC.GROUP.VIEW"];
const viewerCanView = (code) => VIEWER_VIEW.includes(code) && !SENSITIVE_PERMISSIONS.includes(code);
// Clinic roles (requirements section 7). Defaults only: permissions stay editable in the role editor. Reception registers and
// edits patients but not clinical details; the doctor reads patients and edits allergies and medical history.
const RECEPTIONIST_CODES = ["CLINIC.ACCESS", "PATIENT.ACCESS", "PATIENT.REGISTER.ACCESS", "PATIENT.RECORD.ACCESS", "PATIENT.UPDATE.ACCESS", "VISIT.NEW.ACCESS", "PATIENT.VIEW", "PATIENT.ADD", "PATIENT.EDIT", "PATIENT.PHOTO.EDIT", "PATIENT.DOCUMENT.VIEW", "PATIENT.DOCUMENT.ADD", "VISIT.ACCESS", "VISIT.VIEW", "VISIT.ADD", "VISIT.PAYMENT.ADD", "VISIT.CANCEL.ADD", "VISIT.PRINT"];
const DOCTOR_CODES = ["CLINIC.ACCESS", "PATIENT.ACCESS", "PATIENT.RECORD.ACCESS", "PATIENT.VIEW", "PATIENT.CLINICAL.EDIT", "VISIT.ACCESS", "VISIT.VIEW", "OPD.QUEUE.ACCESS", "OPD.CONSULT.VIEW", "OPD.CONSULT.ADD", "OPD.ADDENDUM.ADD", "OPD.ASSESS.ACCESS", "OPD.ASSESS.VIEW", "OPD.PRESCRIPTION.VIEW", "OPD.PRESCRIPTION.ADD", "OPD.PRESCRIPTION.EDIT", "OPD.PRESCRIPTION.PRINT", "OPD.PROCEDURE.VIEW", "OPD.PROCEDURE.ADD", "OPD.PROCEDURE.EDIT", "OPD.INVESTIGATION.VIEW", "OPD.INVESTIGATION.ADD", "OPD.INVESTIGATION.EDIT", "OPD.ADMISSION.VIEW", "OPD.ADMISSION.ADD", "OPD.ADMISSION.EDIT", "OPD.SUMMARY.VIEW", "OPD.SUMMARY.PRINT", "IP.ACCESS", "IP.ADMISSION.ACCESS", "IP.ADMISSION.VIEW", "IP.CHART.ACCESS", "IP.CHART.VIEW", "IP.ROUND.ADD", "IP.DIET.ADD", "IP.SERVICE.ACCESS", "IP.SERVICE.VIEW", "IP.SERVICE.ORDER.ADD", "IP.MEDICINE.ACCESS", "IP.MEDICINE.VIEW", "IP.MEDORDER.ADD", "IP.INVEST.ACCESS", "IP.INVEST.VIEW", "IP.INVEST.ORDER.ADD", "IP.INVEST.REVIEW.ADD", "IP.DISCHARGE.ACCESS", "IP.DISCHARGE.VIEW", "IP.DISCHARGE.ADD", "IP.DISCHARGE.APPROVE.ADD", "IP.DISCHARGE.PRINT"];
const ROLES = [
  ["SUPER_ADMIN", "Super Administrator", () => true],
  ["ADMIN", "Administrator", (code) => code !== "ROLE.ADD" && code !== "ROLE.EDIT"],
  ["RECEPTIONIST", "Receptionist", (code) => RECEPTIONIST_CODES.includes(code)],
  ["DOCTOR", "Doctor", (code) => DOCTOR_CODES.includes(code)],
  [
    "VIEWER",
    "Viewer",
    (code) => {
      if (viewerCanView(code) || code === "CAMPUS.ACCESS") return true;
      // A menu is opened when the Viewer can read something in it - and that View right really exists.
      const { menu, action } = splitPermissionCode(code);
      return action === "ACCESS" && PERMISSION_ROWS.some(([c]) => c === `${menu}.VIEW`) && viewerCanView(`${menu}.VIEW`);
    },
  ],
];

const ORGANIZATIONS = [
  ["TMH", "Travancore Medicity Hospital"],
  ["TDC", "Travancore Dental College"],
  ["TMEDC", "Travancore Medical College"],
  ["QSS", "Quilon Super Speciality"],
  ["TPC", "Travancore Poly Clinic"],
  ["TNC", "Travancore Nursing College"],
  ["TAHS", "Travancore Allied Health School"],
  ["TAHC", "Travancore Allied Health College"],
];

try {
  await conn.beginTransaction();

  // One campus holding eight organizations (open question Q1). Organization ids follow this order on a new database.
  await conn.execute("INSERT IGNORE INTO campuses (code, name) VALUES ('TMC', 'Travancore Medicity Campus')");
  const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = 'TMC'");
  // Explicit ids: an ignored INSERT still uses up an auto-increment value, so repeated seed runs would otherwise
  // number the organizations 10, 11, ... instead of 2 to 8.
  for (const [index, [code, name]] of ORGANIZATIONS.entries()) {
    await conn.execute("INSERT IGNORE INTO organizations (id, campus_id, code, name) VALUES (?, ?, ?, ?)", [index + 1, campus.id, code, name]);
  }

  // Issues the next master code from document_sequences exactly as the app does (DEP0001, DSG0001 ...).
  async function nextCode(documentType, prefix) {
    await conn.execute(
      "INSERT IGNORE INTO document_sequences (campus_id, document_type, sequence_year, last_number) VALUES (?, ?, 0, 0)",
      [campus.id, documentType],
    );
    await conn.execute(
      "UPDATE document_sequences SET last_number = LAST_INSERT_ID(last_number + 1) WHERE campus_id = ? AND document_type = ? AND sequence_year = 0",
      [campus.id, documentType],
    );
    const [[issued]] = await conn.query("SELECT LAST_INSERT_ID() AS n");
    return `${prefix}${String(issued.n).padStart(4, "0")}`;
  }

  // A few non-clinical example departments and designations under the hospital so the screens are not empty
  // (idempotent on the name within the organization). The real lists are for the business to maintain.
  const [[hospital]] = await conn.execute("SELECT id FROM organizations WHERE code = 'TMH'");
  const EXAMPLES = [
    ["departments", "DEPARTMENT", "DEP", ["Administration", "Human Resources", "Information Technology", "Finance & Accounts", "Maintenance & Engineering"]],
    ["designations", "DESIGNATION", "DSG", ["Manager", "Assistant Manager", "Supervisor", "Executive", "Technician", "Clerk"]],
  ];
  for (const [table, documentType, prefix, names] of EXAMPLES) {
    for (const name of names) {
      const [[existing]] = await conn.execute(`SELECT id FROM ${table} WHERE organization_id = ? AND name = ?`, [hospital.id, name]);
      if (existing) continue;
      await conn.execute(`INSERT INTO ${table} (organization_id, code, name) VALUES (?, ?, ?)`, [hospital.id, await nextCode(documentType, prefix), name]);
    }
  }

  // Example buildings -> floors -> rooms (idempotent on the name within the parent).
  async function ensureLocation(table, parentCol, parentId, name, documentType, prefix, level = null) {
    const [[found]] = await conn.execute(`SELECT id FROM ${table} WHERE ${parentCol} = ? AND name = ?`, [parentId, name]);
    if (found) return found.id;
    const code = await nextCode(documentType, prefix);
    const [result] =
      level === null
        ? await conn.execute(`INSERT INTO ${table} (${parentCol}, code, name) VALUES (?, ?, ?)`, [parentId, code, name])
        : await conn.execute(`INSERT INTO ${table} (${parentCol}, code, name, level_number) VALUES (?, ?, ?, ?)`, [parentId, code, name, level]);
    return result.insertId;
  }
  const LOCATIONS = [
    ["Main Hospital Block", [["Ground Floor", 0, ["Reception", "Pharmacy"]], ["First Floor", 1, ["Ward A", "Ward B"]], ["Second Floor", 2, ["Operation Theatre 1"]]]],
    ["Administration Block", [["Ground Floor", 0, ["Board Room", "Accounts Office"]]]],
  ];
  for (const [buildingName, floors] of LOCATIONS) {
    const buildingId = await ensureLocation("buildings", "campus_id", campus.id, buildingName, "BUILDING", "BLD");
    for (const [floorName, level, rooms] of floors) {
      const floorId = await ensureLocation("floors", "building_id", buildingId, floorName, "FLOOR", "FLR", level);
      for (const roomName of rooms) await ensureLocation("rooms", "floor_id", floorId, roomName, "ROOM", "RM");
    }
  }

  // The Doc module's classification lists: trusts/companies, streams, groups and the three-level category tree.
  await seedDocumentMasters(conn, campus.id);
  await seedNumberingPrefixes(conn, campus.id); // UH / OP / IN / RC (migration 0088)
  await seedConsultationDefaults(conn, campus.id); // Morning / Evening sessions and the settings row (migration 0089)
  await seedClinicMasters(conn, campus.id); // patient categories and emergency-contact relationships (migration 0086)
  await seedAddressMasters(conn, campus.id); // India, the states, the districts of Kerala and its localities with pincodes (the HRM address masters)
  await seedInventoryMasters(conn, campus.id); // GST rates (migration 0148), item categories and example items (migration 0094)
  await seedStores(conn, campus.id); // the Main store department and the default store map (migrations 0146 / 0147; a new installation has no MAIN yet)
  await seedSpecialityMasters(conn, campus.id); // specialities and specializations (migration 0099)
  await seedPrescriptionMasters(conn, campus.id); // dosages and frequencies (migration 0110)
  await seedProcedureMasters(conn, campus.id); // procedure groups, categories and procedures (migration 0092)
  await seedEmploymentCategories(conn, campus.id); // HR Policy Draft 2 categories (migration 0043)
  await seedEarnTypes(conn, campus.id); // Fixed wages / Earnings / Deductions (migration 0072)
  await seedPayHeads(conn, campus.id); // the nine InteliQo pay heads, under those earn types
  await seedSeniorityLevels(conn, campus.id); // starting seniority levels (migration 0046)
  await seedLeaveMasters(conn, campus.id); // leave types and entitlements (migration 0052); needs the categories above
  await seedOffShifts(conn, campus.id); // the weekly off and night off duty codes, approved for every active department when created
  await seedAttendanceSetup(conn, campus.id); // the punch sync state and the Default attendance rule (migrations 0075 / 0076 only cover campuses that exist when they run)

  for (const [code, module, description] of PERMISSION_ROWS) {
    await conn.execute(
      "INSERT IGNORE INTO permissions (code, module, description) VALUES (?, ?, ?)",
      [code, module, description],
    );
  }
  for (const [code, name, filter] of ROLES) {
    await conn.execute(
      "INSERT IGNORE INTO roles (code, name, is_system) VALUES (?, ?, 1)",
      [code, name],
    );
    const [[role]] = await conn.execute("SELECT id FROM roles WHERE code = ?", [code]);
    for (const [permCode] of PERMISSION_ROWS.filter(([c]) => filter(c))) {
      const [[perm]] = await conn.execute("SELECT id FROM permissions WHERE code = ?", [permCode]);
      await conn.execute(
        "INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)",
        [role.id, perm.id],
      );
    }
  }

  await seedProfileCompletionFields(conn, campus.id);

  const username = env.SEED_ADMIN_USERNAME || "admin";
  const [[existing]] = await conn.execute("SELECT id FROM users WHERE username = ?", [username]);
  if (!existing) {
    if (!env.SEED_ADMIN_PASSWORD) throw new Error("SEED_ADMIN_PASSWORD is not set in .env");
    const passwordHash = await hash(env.SEED_ADMIN_PASSWORD, {
      algorithm: 2, // Argon2id
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    const [result] = await conn.execute(
      `INSERT INTO users (username, email, display_name, password_hash, must_change_password)
       VALUES (?, ?, 'System Administrator', ?, 1)`,
      [username, env.SEED_ADMIN_EMAIL || null, passwordHash],
    );
    const [[superAdmin]] = await conn.execute("SELECT id FROM roles WHERE code = 'SUPER_ADMIN'");
    await conn.execute(
      "INSERT INTO user_role_assignments (user_id, role_id, campus_id) VALUES (?, ?, ?)",
      [result.insertId, superAdmin.id, campus.id],
    );
    console.log(`Created admin user "${username}" (must change password at first login).`);
  } else {
    console.log(`Admin user "${username}" already exists; left unchanged.`);
  }

  await conn.commit();
  console.log("Seed complete.");
} catch (error) {
  await conn.rollback();
  console.error("Seed failed:", error.sqlMessage || error.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
