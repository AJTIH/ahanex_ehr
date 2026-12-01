import "server-only";
import { db } from "@/lib/db/mysql";

// SQL for the rows that hang off a patient: the address history, emergency contacts and allergies. No business rules.
// Every write takes the caller's transaction connection as its last argument.

const isoTime = (value) => (value instanceof Date ? value.toISOString() : String(value));

// ---- addresses: one current row per patient (unique key on current_key); a change is a new row ----

export async function getCurrentAddress(patientId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, patient_id, line1, line2, city, district, state, pincode, perm_line1, perm_line2, perm_city, perm_district, perm_state, perm_pincode, created_at
       FROM patient_addresses WHERE patient_id = ? AND is_current = 1 LIMIT 1`,
    [patientId],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), patientId: Number(r.patient_id), line1: r.line1, line2: r.line2, city: r.city, district: r.district, state: r.state, pincode: r.pincode,
    // The permanent address of the same version; null for a row saved before it was asked (shown as "same as present").
    permanent: r.perm_line1 ? { line1: r.perm_line1, line2: r.perm_line2, city: r.perm_city, district: r.perm_district, state: r.perm_state, pincode: r.perm_pincode } : null,
    createdAt: isoTime(r.created_at) } : null;
}

// The old current row stops being current first, so the unique key never sees two current rows.
export async function retireCurrentAddress(patientId, conn = db) {
  await conn.execute("UPDATE patient_addresses SET is_current = 0 WHERE patient_id = ? AND is_current = 1", [patientId]);
}

export async function insertAddress(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO patient_addresses (patient_id, line1, line2, city, district, state, pincode,
                                    perm_line1, perm_line2, perm_city, perm_district, perm_state, perm_pincode, is_current, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [d.patientId, d.line1, d.line2 ?? null, d.city ?? null, d.district ?? null, d.state ?? null, d.pincode ?? null,
      d.permanent?.line1 ?? null, d.permanent?.line2 ?? null, d.permanent?.city ?? null, d.permanent?.district ?? null, d.permanent?.state ?? null, d.permanent?.pincode ?? null, d.createdBy],
  );
  return Number(result.insertId);
}

// ---- emergency contacts ----

const mapContact = (r) => ({
  id: Number(r.id), patientId: Number(r.patient_id), contactName: r.contact_name, relationshipId: Number(r.relationship_id),
  relationshipName: r.relationship_name, mobileNo: r.mobile_no, isPrimary: Boolean(Number(r.is_primary)), isActive: Boolean(Number(r.is_active)),
});

export async function listContacts(patientId, { activeOnly = true } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id, c.patient_id, c.contact_name, c.relationship_id, r.name AS relationship_name, c.mobile_no, c.is_primary, c.is_active
       FROM patient_emergency_contacts c JOIN relationships r ON r.id = c.relationship_id
      WHERE c.patient_id = ? ${activeOnly ? "AND c.is_active = 1" : ""}
      ORDER BY c.is_primary DESC, c.id LIMIT 50`,
    [patientId],
  );
  return rows.map(mapContact);
}

export async function insertContact(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO patient_emergency_contacts (patient_id, contact_name, relationship_id, mobile_no, is_primary, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [d.patientId, d.contactName, d.relationshipId, d.mobileNo, d.isPrimary ? 1 : 0, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateContact(id, d, conn = db) {
  await conn.execute(
    `UPDATE patient_emergency_contacts SET contact_name = ?, relationship_id = ?, mobile_no = ?, is_primary = ?, is_active = ?, updated_by = ?
      WHERE id = ?`,
    [d.contactName, d.relationshipId, d.mobileNo, d.isPrimary ? 1 : 0, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}

// ---- allergies: a resolved allergy is deactivated, never deleted ----

const mapAllergy = (r) => ({
  id: Number(r.id), patientId: Number(r.patient_id), allergen: r.allergen, reaction: r.reaction, severity: r.severity,
  isActive: Boolean(Number(r.is_active)), notedAt: isoTime(r.noted_at),
});

export async function listAllergies(patientId, { activeOnly = true } = {}, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, patient_id, allergen, reaction, severity, is_active, noted_at
       FROM patient_allergies WHERE patient_id = ? ${activeOnly ? "AND is_active = 1" : ""}
      ORDER BY is_active DESC, FIELD(severity, 'SEVERE', 'MODERATE', 'MILD'), id LIMIT 100`,
    [patientId],
  );
  return rows.map(mapAllergy);
}

export async function getAllergy(id, conn = db) {
  const [rows] = await conn.execute("SELECT id, patient_id, allergen, reaction, severity, is_active, noted_at FROM patient_allergies WHERE id = ? LIMIT 1", [id]);
  return rows[0] ? mapAllergy(rows[0]) : null;
}

export async function insertAllergy(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO patient_allergies (patient_id, allergen, reaction, severity, noted_by) VALUES (?, ?, ?, ?, ?)",
    [d.patientId, d.allergen, d.reaction ?? null, d.severity ?? null, d.notedBy],
  );
  return Number(result.insertId);
}

export async function updateAllergy(id, d, conn = db) {
  await conn.execute(
    "UPDATE patient_allergies SET allergen = ?, reaction = ?, severity = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [d.allergen, d.reaction ?? null, d.severity ?? null, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}
