import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

// `master` is an entry of CLINIC_MASTERS: its table and flag column are fixed constants, never request input.
const columns = (master) => `id, campus_id, code, name, ${master.flag ? master.flag.column : "0"} AS flag, is_active`;

// The list is always limited to one campus (the actor's).
export async function listRows(master, campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${columns(master)} FROM ${master.table} WHERE campus_id = ? ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(master, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${columns(master)} FROM ${master.table} WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

// Code and name are each unique within the campus.
export async function findByCode(master, campusId, code, conn = db) {
  const [rows] = await conn.execute(`SELECT id FROM ${master.table} WHERE campus_id = ? AND code = ? LIMIT 1`, [campusId, code]);
  return rows[0] ?? null;
}

export async function findByName(master, campusId, name, conn = db) {
  const [rows] = await conn.execute(`SELECT id FROM ${master.table} WHERE campus_id = ? AND name = ? LIMIT 1`, [campusId, name]);
  return rows[0] ?? null;
}

export async function insertRow(master, d, conn = db) {
  if (master.flag) {
    const [result] = await conn.execute(`INSERT INTO ${master.table} (campus_id, code, name, ${master.flag.column}, created_by) VALUES (?, ?, ?, ?, ?)`, [
      d.campusId,
      d.code,
      d.name,
      d.flag ? 1 : 0,
      d.createdBy,
    ]);
    return result.insertId;
  }
  const [result] = await conn.execute(`INSERT INTO ${master.table} (campus_id, code, name, created_by) VALUES (?, ?, ?, ?)`, [d.campusId, d.code, d.name, d.createdBy]);
  return result.insertId;
}

export async function updateRow(master, id, d, conn = db) {
  if (master.flag) {
    await conn.execute(`UPDATE ${master.table} SET code = ?, name = ?, ${master.flag.column} = ?, is_active = ?, updated_by = ? WHERE id = ?`, [
      d.code,
      d.name,
      d.flag ? 1 : 0,
      d.isActive ? 1 : 0,
      d.updatedBy,
      id,
    ]);
    return;
  }
  await conn.execute(`UPDATE ${master.table} SET code = ?, name = ?, is_active = ?, updated_by = ? WHERE id = ?`, [d.code, d.name, d.isActive ? 1 : 0, d.updatedBy, id]);
}
