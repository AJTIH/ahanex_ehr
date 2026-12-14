import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only: items and suppliers. Lists are bounded (rule 16).
const LIST_LIMIT = 2000;
const flag = (v) => Boolean(Number(v));

// ---- items ----
const mapItem = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  categoryId: Number(r.category_id),
  categoryName: r.category_name,
  unit: r.unit,
  reorderLevel: Number(r.reorder_level),
  trackExpiry: flag(r.track_expiry),
  hsnCode: r.hsn_code ?? null,
  defaultGstRate: r.default_gst_rate == null ? null : String(r.default_gst_rate),
  reorderQuantity: Number(r.reorder_quantity ?? 0),
  preferredSupplierId: r.preferred_supplier_id == null ? null : Number(r.preferred_supplier_id),
  isActive: flag(r.is_active),
});

const ITEM_SELECT = `SELECT i.id, i.campus_id, i.code, i.name, i.category_id, c.name AS category_name, i.unit, i.reorder_level, i.track_expiry,
            i.hsn_code, i.default_gst_rate, i.reorder_quantity, i.preferred_supplier_id, i.is_active
       FROM items i JOIN item_categories c ON c.id = i.category_id`;

export async function listItems(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(`${ITEM_SELECT} WHERE i.campus_id = ? ${activeOnly ? "AND i.is_active = 1" : ""} ORDER BY i.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapItem);
}

export async function getItem(id, conn = db) {
  const [rows] = await conn.execute(`${ITEM_SELECT} WHERE i.id = ? LIMIT 1`, [id]);
  return rows[0] ? mapItem(rows[0]) : null;
}

export async function findItemByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM items WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function findItemByName(campusId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM items WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, name]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertItem(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO items (campus_id, code, name, category_id, unit, reorder_level, track_expiry, hsn_code, default_gst_rate, reorder_quantity, preferred_supplier_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.campusId,
      d.code,
      d.name,
      d.categoryId,
      d.unit,
      d.reorderLevel,
      d.trackExpiry ? 1 : 0,
      d.hsnCode ?? null,
      d.defaultGstRate ?? null,
      d.reorderQuantity ?? 0,
      d.preferredSupplierId ?? null,
      d.createdBy,
    ],
  );
  return result.insertId;
}

export async function updateItem(id, d, conn = db) {
  await conn.execute(
    `UPDATE items SET code = ?, name = ?, category_id = ?, unit = ?, reorder_level = ?, track_expiry = ?, hsn_code = ?, default_gst_rate = ?, reorder_quantity = ?,
            preferred_supplier_id = ?, is_active = ?, updated_by = ? WHERE id = ?`,
    [
      d.code,
      d.name,
      d.categoryId,
      d.unit,
      d.reorderLevel,
      d.trackExpiry ? 1 : 0,
      d.hsnCode ?? null,
      d.defaultGstRate ?? null,
      d.reorderQuantity ?? 0,
      d.preferredSupplierId ?? null,
      d.isActive ? 1 : 0,
      d.updatedBy,
      id,
    ],
  );
}

// The item's batches that any store still holds a quantity of (department_stock, every store; a batch in two stores counts once).
export async function countStockedBatches(itemId, conn = db) {
  const [rows] = await conn.execute(
    "SELECT COUNT(DISTINCT b.id) AS n FROM stock_batches b JOIN department_stock ds ON ds.batch_id = b.id WHERE b.item_id = ? AND ds.qty_on_hand > 0",
    [itemId],
  );
  return Number(rows[0].n);
}

export async function countBatches(itemId, conn = db) {
  const [rows] = await conn.execute("SELECT COUNT(*) AS n FROM stock_batches WHERE item_id = ?", [itemId]);
  return Number(rows[0].n);
}

// ---- suppliers ----
const mapSupplier = (r) => ({
  id: Number(r.id),
  campusId: Number(r.campus_id),
  code: r.code,
  name: r.name,
  contactName: r.contact_name ?? null,
  mobileNo: r.mobile_no ?? null,
  email: r.email ?? null,
  address: r.address ?? null,
  gstin: r.gstin ?? null,
  pan: r.pan ?? null,
  stateCode: r.state_code ?? null,
  drugLicenceNo: r.drug_licence_no ?? null,
  paymentTerms: r.payment_terms ?? null,
  isActive: flag(r.is_active),
});

const SUPPLIER_COLUMNS = "id, campus_id, code, name, contact_name, mobile_no, email, address, gstin, pan, state_code, drug_licence_no, payment_terms, is_active";

export async function listSuppliers(campusId, { activeOnly = false } = {}, conn = db) {
  const [rows] = await conn.execute(`SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE campus_id = ? ${activeOnly ? "AND is_active = 1" : ""} ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map(mapSupplier);
}

export async function getSupplier(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? mapSupplier(rows[0]) : null;
}

export async function findSupplierByCode(campusId, code, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM suppliers WHERE campus_id = ? AND code = ? LIMIT 1", [campusId, code]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function findSupplierByName(campusId, name, conn = db) {
  const [rows] = await conn.execute("SELECT id FROM suppliers WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, name]);
  return rows[0] ? Number(rows[0].id) : null;
}

export async function insertSupplier(d, conn = db) {
  const [result] = await conn.execute(
    `INSERT INTO suppliers (campus_id, code, name, contact_name, mobile_no, email, address, gstin, pan, state_code, drug_licence_no, payment_terms, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.campusId,
      d.code,
      d.name,
      d.contactName,
      d.mobileNo,
      d.email,
      d.address,
      d.gstin ?? null,
      d.pan ?? null,
      d.stateCode ?? null,
      d.drugLicenceNo ?? null,
      d.paymentTerms ?? null,
      d.createdBy,
    ],
  );
  return result.insertId;
}

export async function updateSupplier(id, d, conn = db) {
  await conn.execute(
    `UPDATE suppliers SET code = ?, name = ?, contact_name = ?, mobile_no = ?, email = ?, address = ?, gstin = ?, pan = ?, state_code = ?, drug_licence_no = ?,
            payment_terms = ?, is_active = ?, updated_by = ? WHERE id = ?`,
    [
      d.code,
      d.name,
      d.contactName,
      d.mobileNo,
      d.email,
      d.address,
      d.gstin ?? null,
      d.pan ?? null,
      d.stateCode ?? null,
      d.drugLicenceNo ?? null,
      d.paymentTerms ?? null,
      d.isActive ? 1 : 0,
      d.updatedBy,
      id,
    ],
  );
}
