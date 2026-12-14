import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The credit customer master.
const COLUMNS = "id, campus_id, code, name, customer_type, contact_person, phone, is_active";
const map = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  customerType: r.customer_type,
  contactPerson: r.contact_person,
  phone: r.phone,
  isActive: Boolean(Number(r.is_active)),
});

export async function listCreditCustomers(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ip_credit_customers WHERE campus_id = ? ${activeOnly ? "AND is_active = 1" : ""} ORDER BY name LIMIT 500`, [campusId]);
  return rows.map(map);
}

export async function getCreditCustomer(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM ip_credit_customers WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? map(rows[0]) : null;
}

export async function setCreditCustomerActive(id, { isActive, updatedBy }, conn = db) {
  await conn.execute("UPDATE ip_credit_customers SET is_active = ?, updated_by = ? WHERE id = ?", [isActive ? 1 : 0, updatedBy, id]);
}

export async function insertCreditCustomer(d, conn = db) {
  const [result] = await conn.execute(
    "INSERT INTO ip_credit_customers (campus_id, code, name, customer_type, contact_person, phone, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [d.campusId, d.code, d.name, d.customerType, d.contactPerson, d.phone, d.isActive ? 1 : 0, d.createdBy],
  );
  return Number(result.insertId);
}

export async function updateCreditCustomer(id, d, conn = db) {
  await conn.execute(
    "UPDATE ip_credit_customers SET name = ?, customer_type = ?, contact_person = ?, phone = ?, is_active = ?, updated_by = ? WHERE id = ?",
    [d.name, d.customerType, d.contactPerson, d.phone, d.isActive ? 1 : 0, d.updatedBy, id],
  );
}
