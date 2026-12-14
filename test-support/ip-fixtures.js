// Fixtures for the IP integration tests: a department, a doctor, a bed and a patient in the throwaway test database, and an admin actor who holds every
// IP right (the ADMIN role). Every call makes its own rows with unique codes, so tests never collide.
import { db } from "@/lib/db/mysql";
import { actorFor } from "./integration-actor.js";
import { campusId, createUserWithRole, one, unique } from "./integration-db.js";

export async function ipActor(roleCode = "ADMIN") {
  const campus = await campusId();
  return actorFor(await createUserWithRole({ roleCode, campus }), campus);
}

// A short unique code for the narrow columns (10 characters): process id + a counter, so two test files never collide.
let seq = 0;
const short = (prefix) => `${prefix}${process.pid.toString(36)}${(Date.now() % 1679616).toString(36)}${(++seq).toString(36)}`.slice(0, 10).toUpperCase();

async function insert(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

export async function createDepartment() {
  const org = await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [await campusId()]);
  return insert("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [org.id, unique("D").slice(0, 28), unique("Dept")]);
}

export async function createDoctor({ specialityId = null } = {}) {
  return insert("INSERT INTO doctors (campus_id, full_name, speciality_id) VALUES (?, ?, ?)", [await campusId(), unique("Dr"), specialityId]);
}

// A clinical department: one with an active speciality, which is what an admission accepts. Returns { departmentId, specialityId }; a doctor of that speciality
// is createDoctor({ specialityId }).
export async function createClinicalDepartment() {
  const departmentId = await createDepartment();
  const specialityId = await insert("INSERT INTO specialities (campus_id, department_id, code, name) VALUES (?, ?, ?, ?)", [await campusId(), departmentId, short("SP"), unique("Speciality")]);
  return { departmentId, specialityId };
}

export async function createPatient(creatorId) {
  const campus = await campusId();
  let category = await one("SELECT id FROM patient_categories WHERE campus_id = ? LIMIT 1", [campus]);
  if (!category) category = { id: await insert("INSERT INTO patient_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, "IT", "Integration"]) };
  const name = unique("Patient");
  return insert(
    "INSERT INTO patients (campus_id, uhid, full_name, full_name_search, date_of_birth, gender, mobile_no, category_id, created_by) VALUES (?, ?, ?, ?, '1990-01-01', 'FEMALE', '9000000000', ?, ?)",
    [campus, unique("U").slice(0, 20), name, name.toLowerCase(), category.id, creatorId],
  );
}

// The IP setup that migration 0132 makes for the campuses that exist when it runs: the room types, the "Room rent" head and the campus setting. The shared
// test database is migrated while empty, so none of it exists; this makes it once per campus (INSERT IGNORE, so a database that has it is left alone).
const ipSetups = new Map();
export async function ensureIpSetup(campus) {
  const key = Number(campus);
  if (!ipSetups.has(key)) {
    const done = (async () => {
      await db.execute(
        `INSERT IGNORE INTO room_types (campus_id, code, name, short_name, is_icu)
         SELECT ?, v.code, v.name, v.short_name, v.is_icu FROM (
           SELECT 'GENERAL' AS code, 'General ward' AS name, 'GEN' AS short_name, 0 AS is_icu
           UNION ALL SELECT 'SEMI_PRIVATE', 'Semi-private', 'SEMI', 0 UNION ALL SELECT 'PRIVATE', 'Private room', 'PVT', 0
           UNION ALL SELECT 'DELUXE', 'Deluxe room', 'DLX', 0 UNION ALL SELECT 'ICU', 'ICU', 'ICU', 1
           UNION ALL SELECT 'MICU', 'MICU', 'MICU', 1 UNION ALL SELECT 'SICU', 'SICU', 'SICU', 1
           UNION ALL SELECT 'NICU', 'NICU', 'NICU', 1 UNION ALL SELECT 'PICU', 'PICU', 'PICU', 1
           UNION ALL SELECT 'LABOUR', 'Labour room', 'LABOUR', 0 UNION ALL SELECT 'ISOLATION', 'Isolation room', 'ISO', 0
           UNION ALL SELECT 'DAY_CARE', 'Day care', 'DAYCARE', 0) v`,
        [key],
      );
      await db.execute("INSERT IGNORE INTO procedure_groups (campus_id, code, name) VALUES (?, 'ACCOM', 'Accommodation')", [key]);
      await db.execute("INSERT IGNORE INTO procedure_categories (campus_id, group_id, code, name) SELECT ?, g.id, 'ROOMRENT', 'Room rent' FROM procedure_groups g WHERE g.campus_id = ? AND g.name = 'Accommodation'", [key, key]);
      await db.execute("INSERT IGNORE INTO room_rent_settings (campus_id) VALUES (?)", [key]);
      await db.execute(
        `UPDATE room_rent_settings s
           JOIN procedure_groups g ON g.campus_id = s.campus_id AND g.name = 'Accommodation'
           JOIN procedure_categories pc ON pc.group_id = g.id AND pc.name = 'Room rent'
            SET s.room_rent_category_id = pc.id
          WHERE s.campus_id = ? AND s.room_rent_category_id IS NULL`,
        [key],
      );
    })();
    ipSetups.set(key, done);
    done.catch(() => ipSetups.delete(key));
  }
  return ipSetups.get(key);
}
// A bed in its own room. `category` is the code of a room type (GENERAL, ICU ... are seeded by the migration).
export async function createBed(category = "GENERAL") {
  const campus = await campusId();
  await ensureIpSetup(campus);
  const roomType = await one("SELECT id FROM room_types WHERE campus_id = ? AND code = ?", [campus, category]);
  if (!roomType) throw new Error(`The test database has no room type ${category}.`);
  const building = await insert("INSERT INTO buildings (campus_id, code, name) VALUES (?, ?, ?)", [campus, unique("B").slice(0, 28), unique("Building")]);
  const floor = await insert("INSERT INTO floors (building_id, code, name) VALUES (?, ?, ?)", [building, "F1", "Floor 1"]);
  const room = await insert("INSERT INTO rooms (floor_id, code, name) VALUES (?, ?, ?)", [floor, "R1", "Room 1"]);
  return insert("INSERT INTO beds (campus_id, room_id, bed_no, category, room_type_id) VALUES (?, ?, '1', ?, ?)", [campus, room, category, roomType.id]);
}

// The room a bed is in.
export async function roomOfBed(bedId) {
  return Number((await one("SELECT room_id FROM beds WHERE id = ?", [bedId])).room_id);
}

// A nursing station (in its own department) holding the given rooms.
export async function createStation({ roomIds = [], isActive = true } = {}) {
  const campus = await campusId();
  const stationId = await insert("INSERT INTO ip_nursing_stations (campus_id, code, name, department_id, is_active) VALUES (?, ?, ?, ?, ?)", [campus, unique("NS").slice(0, 20), unique("Station"), await createDepartment(), isActive ? 1 : 0]);
  for (const roomId of roomIds) await insert("INSERT INTO ip_nursing_station_rooms (station_id, room_id) VALUES (?, ?)", [stationId, roomId]);
  return stationId;
}

// A room-rent rate in force for the room type with this code (room rent cannot be finished without one). `extraHeads`: [{ categoryId, dayRate }] adds other heads.
export async function createTariff(actor, roomTypeCode, rate = "1000.00", extraHeads = []) {
  await ensureIpSetup(actor.activeCampusId);
  const roomType = await one("SELECT id FROM room_types WHERE campus_id = ? AND code = ?", [actor.activeCampusId, roomTypeCode]);
  const head = await one("SELECT room_rent_category_id AS id FROM room_rent_settings WHERE campus_id = ?", [actor.activeCampusId]);
  const sql = "INSERT INTO room_type_rates (campus_id, room_type_id, procedure_category_id, payer, day_rate, hourly_rate, effective_from, created_by) VALUES (?, ?, ?, 'ALL', ?, 0, '2020-01-01', ?) ON DUPLICATE KEY UPDATE day_rate = VALUES(day_rate)";
  await db.execute(sql, [actor.activeCampusId, roomType.id, head.id, rate, actor.id]);
  for (const h of extraHeads) await db.execute(sql, [actor.activeCampusId, roomType.id, h.categoryId, h.dayRate, actor.id]);
}

// The input of ipAdmissionService.admit for a fresh patient, doctor and department (and a bed when given).
export async function admissionInput(actor, { bedId, overrides = {} } = {}) {
  // A bed is mandatory on an admission: when the test names none, it gets a fresh one (pass bedId: null to test the refusal).
  if (bedId === undefined) bedId = await createBed();
  const { departmentId, specialityId } = await createClinicalDepartment();
  const [patientId, doctorId] = await Promise.all([createPatient(actor.id), createDoctor({ specialityId })]);
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return {
    patientId, bedId, admittedDate: today, admittedTime: "00:01", admissionType: "DIRECT", admissionSource: "DIRECT", departmentId, admittingDoctorId: doctorId, consultantDoctorId: doctorId,
    provisionalDiagnosis: "Fever", admissionReason: "Observation", bystanderName: "Bystander", bystanderMobile: "9111111111", insuranceType: "CASH", ...overrides,
  };
}

// A billable service (or an investigation test when `investigation` is true) in its own group and category, with the rate limits of the Procedure master.
export async function createProcedure({ investigation = false, rate = "500.00", min = "400.00", max = "600.00" } = {}) {
  const campus = await campusId();
  const group = await insert("INSERT INTO procedure_groups (campus_id, code, name, is_investigation) VALUES (?, ?, ?, ?)", [campus, short("G"), unique("Group"), investigation ? 1 : 0]);
  const category = await insert("INSERT INTO procedure_categories (campus_id, group_id, code, name) VALUES (?, ?, ?, ?)", [campus, group, short("C"), unique("Category")]);
  const code = short("P");
  return { id: await insert("INSERT INTO procedures (campus_id, code, name, group_id, category_id, rate, min_amount, max_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [campus, code, unique("Proc"), group, category, rate, min, max]), code };
}

// The campus's Main store: the department coded MAIN (made a store), as migration 0146 makes it. The shared test database is migrated while
// empty, so 0146 made none; the seed (database/seeds/stores.js) normally creates it afterwards. The first call finds that MAIN (or, on a database
// seeded without it, makes one in the campus's lowest-id active organization, as 0146 does) and, like 0146, points PHARMACY, IP_MEDICINES and
// PURCHASE at it as their default store when the module has no store mapped yet (a test that remaps a module is left alone). Remembered per
// campus, so two calls at once never make two.
const STORE_MAP_MODULES = ["PHARMACY", "IP_MEDICINES", "PURCHASE"];
const mainStores = new Map();
export async function mainDepartmentId(campus) {
  const campusKey = Number(campus ?? (await campusId()));
  if (!mainStores.has(campusKey)) {
    const found = (async () => {
      let main = await one("SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.code = 'MAIN' ORDER BY d.id LIMIT 1", [campusKey]);
      if (main) {
        await db.execute("UPDATE departments SET is_store = 1 WHERE id = ?", [main.id]);
      } else {
        const org = await one("SELECT MIN(id) AS id FROM organizations WHERE campus_id = ? AND is_active = 1", [campusKey]);
        main = { id: await insert("INSERT INTO departments (organization_id, code, name, is_store) VALUES (?, 'MAIN', 'Main store', 1)", [org.id]) };
      }
      const mainId = Number(main.id);
      for (const moduleCode of STORE_MAP_MODULES) {
        await db.execute(
          `INSERT INTO store_module_map (campus_id, module_code, department_id, is_default)
           SELECT ?, ?, ?, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM store_module_map WHERE campus_id = ? AND module_code = ?)`,
          [campusKey, moduleCode, mainId, campusKey, moduleCode],
        );
      }
      return mainId;
    })();
    mainStores.set(campusKey, found);
    found.catch(() => mainStores.delete(campusKey));
  }
  return mainStores.get(campusKey);
}

// Puts `quantity` of a batch into a store's stock (department_stock) with its opening RECEIPT ledger row, so SUM(ledger) = quantity held.
export async function stockInto(departmentId, batchId, quantity) {
  const batch = await one("SELECT campus_id, item_id FROM stock_batches WHERE id = ?", [batchId]);
  await db.execute(
    "INSERT INTO department_stock (campus_id, department_id, batch_id, qty_on_hand) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + ?",
    [batch.campus_id, departmentId, batchId, quantity, quantity],
  );
  if (quantity <= 0) return;
  const held = Number((await one("SELECT qty_on_hand AS q FROM department_stock WHERE department_id = ? AND batch_id = ?", [departmentId, batchId])).q);
  const user = await one("SELECT MIN(id) AS id FROM users");
  await db.execute(
    "INSERT INTO stock_ledger (campus_id, department_id, item_id, batch_id, movement_type, quantity, balance_after, source_type, source_id, reason, created_by) VALUES (?, ?, ?, ?, 'RECEIPT', ?, ?, 'PURCHASE_RECEIPT', 0, 'Test opening stock', ?)",
    [batch.campus_id, departmentId, batch.item_id, batchId, quantity, held, user.id],
  );
}

// A medicine with one batch in stock in the Main store (not near expiry). Returns { itemId, batchId }.
export async function createStockedItem({ quantity = 10, mrp = "5.00" } = {}) {
  const campus = await campusId();
  const mainId = await mainDepartmentId(campus);
  const category = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Cat")]);
  const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M"), unique("Medicine"), category]);
  const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp) VALUES (?, ?, ?, '2099-01-01', ?, ?)", [campus, itemId, unique("BN").slice(0, 40), mrp, mrp]);
  await stockInto(mainId, batchId, quantity);
  return { itemId, batchId };
}

// An admission standing now (in a fresh bed). Returns its id.
export async function standingAdmission(actor) {
  const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
  return (await ipAdmissionService.admit(actor, await admissionInput(actor))).id;
}

export const tomorrowInClinic = () => new Date(Date.now() + 5.5 * 3600 * 1000 + 24 * 3600 * 1000).toISOString().slice(0, 10);

// A ledger entry written straight into the IP account (ADVANCE, DEPOSIT, REFUND_ADVANCE ...): the IP billing screen that used to take these is gone, and the
// tests that need money in the account put it there. The account figures are still worked out by ipBillService.
export async function ledgerEntry(actor, admissionId, entryType, amount) {
  const [result] = await db.execute(
    "INSERT INTO ip_account_entries (campus_id, admission_id, entry_type, amount, mode, reference, document_no, reason, created_by) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)",
    [actor.activeCampusId, admissionId, entryType, amount, entryType.startsWith("REFUND") || entryType === "DISCOUNT" ? null : "CASH", unique("LG").slice(-20), entryType.startsWith("REFUND") ? "Test" : null, actor.id],
  );
  return Number(result.insertId);
}
