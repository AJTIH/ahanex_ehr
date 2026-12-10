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

export async function createDoctor() {
  return insert("INSERT INTO doctors (campus_id, full_name) VALUES (?, ?)", [await campusId(), unique("Dr")]);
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

// A bed in its own room. `category` is the code of a room type (GENERAL, ICU ... are seeded by the migration).
export async function createBed(category = "GENERAL") {
  const campus = await campusId();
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
  const roomType = await one("SELECT id FROM room_types WHERE campus_id = ? AND code = ?", [actor.activeCampusId, roomTypeCode]);
  const head = await one("SELECT room_rent_category_id AS id FROM room_rent_settings WHERE campus_id = ?", [actor.activeCampusId]);
  const sql = "INSERT INTO room_type_rates (campus_id, room_type_id, procedure_category_id, payer, day_rate, hourly_rate, effective_from, created_by) VALUES (?, ?, ?, 'ALL', ?, 0, '2020-01-01', ?)";
  await db.execute(sql, [actor.activeCampusId, roomType.id, head.id, rate, actor.id]);
  for (const h of extraHeads) await db.execute(sql, [actor.activeCampusId, roomType.id, h.categoryId, h.dayRate, actor.id]);
}

// The input of ipAdmissionService.admit for a fresh patient, doctor and department (and a bed when given).
export async function admissionInput(actor, { bedId = null, overrides = {} } = {}) {
  const [patientId, departmentId, doctorId] = await Promise.all([createPatient(actor.id), createDepartment(), createDoctor()]);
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

// A medicine with one batch in stock (not near expiry). Returns { itemId, batchId }.
export async function createStockedItem({ quantity = 10, mrp = "5.00" } = {}) {
  const campus = await campusId();
  const category = await insert("INSERT INTO item_categories (campus_id, code, name) VALUES (?, ?, ?)", [campus, short("K"), unique("Cat")]);
  const itemId = await insert("INSERT INTO items (campus_id, code, name, category_id, unit) VALUES (?, ?, ?, ?, 'TAB')", [campus, short("M"), unique("Medicine"), category]);
  const batchId = await insert("INSERT INTO stock_batches (campus_id, item_id, batch_no, expiry_date, unit_cost, mrp, qty_on_hand) VALUES (?, ?, ?, '2099-01-01', ?, ?, ?)", [campus, itemId, unique("BN").slice(0, 40), mrp, mrp, quantity]);
  return { itemId, batchId };
}

// An admission standing now (no bed). Returns its id.
export async function standingAdmission(actor) {
  const { ipAdmissionService } = await import("@/features/ip-admission/services/ipAdmissionService");
  return (await ipAdmissionService.admit(actor, await admissionInput(actor))).id;
}

export const tomorrowInClinic = () => new Date(Date.now() + 5.5 * 3600 * 1000 + 24 * 3600 * 1000).toISOString().slice(0, 10);
