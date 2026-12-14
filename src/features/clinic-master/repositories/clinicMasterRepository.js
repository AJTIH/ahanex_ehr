import "server-only";
import { db } from "@/lib/db/mysql";

const LIST_LIMIT = 1000; // bounded list (rule 16)

// `master` is an entry of CLINIC_MASTERS: its table, flag column and department column are fixed constants, never request input.
// A master with a `department` link also returns the department's id and name.
const columns = (master) =>
  `m.id, m.campus_id, m.code, m.name, ${master.flag ? `m.${master.flag.column}` : "0"} AS flag, m.is_active` +
  (master.choice ? `, m.${master.choice.column} AS choice` : "") +
  (master.amount ? `, m.${master.amount.column} AS amount` : "") +
  (master.department ? `, m.${master.department.column} AS department_id, dp.name AS department_name` : "") +
  (master.speciality ? `, m.${master.speciality.column} AS speciality_id, sp.name AS speciality_name` : "");
const from = (master) =>
  `FROM ${master.table} m` +
  (master.department ? ` LEFT JOIN departments dp ON dp.id = m.${master.department.column}` : "") +
  (master.speciality ? ` LEFT JOIN specialities sp ON sp.id = m.${master.speciality.column}` : "");

// The list is always limited to one campus (the actor's).
export async function listRows(master, campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT ${columns(master)} ${from(master)} WHERE m.campus_id = ? ORDER BY m.name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows;
}

export async function getRow(master, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${columns(master)} ${from(master)} WHERE m.id = ? LIMIT 1`, [id]);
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
  const names = ["campus_id", "code", "name"];
  const values = [d.campusId, d.code, d.name];
  if (master.flag) {
    names.push(master.flag.column);
    values.push(d.flag ? 1 : 0);
  }
  if (master.choice) {
    names.push(master.choice.column, master.choice.syncColumn);
    values.push(d.choice, d.choice === master.choice.syncValue ? 1 : 0);
  }
  if (master.department) {
    names.push(master.department.column);
    values.push(d.departmentId ?? null);
  }
  if (master.speciality) {
    names.push(master.speciality.column);
    values.push(d.specialityId ?? null);
  }
  if (master.amount) {
    names.push(master.amount.column);
    values.push(d.amount ?? null);
  }
  names.push("created_by");
  values.push(d.createdBy);
  const [result] = await conn.execute(`INSERT INTO ${master.table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, values);
  return result.insertId;
}

export async function updateRow(master, id, d, conn = db) {
  const sets = ["code = ?", "name = ?"];
  const values = [d.code, d.name];
  if (master.flag) {
    sets.push(`${master.flag.column} = ?`);
    values.push(d.flag ? 1 : 0);
  }
  if (master.choice) {
    sets.push(`${master.choice.column} = ?`, `${master.choice.syncColumn} = ?`);
    values.push(d.choice, d.choice === master.choice.syncValue ? 1 : 0);
  }
  if (master.department) {
    sets.push(`${master.department.column} = ?`);
    values.push(d.departmentId ?? null);
  }
  if (master.speciality) {
    sets.push(`${master.speciality.column} = ?`);
    values.push(d.specialityId ?? null);
  }
  if (master.amount) {
    sets.push(`${master.amount.column} = ?`);
    values.push(d.amount ?? null);
  }
  sets.push("is_active = ?", "updated_by = ?");
  values.push(d.isActive ? 1 : 0, d.updatedBy, id);
  await conn.execute(`UPDATE ${master.table} SET ${sets.join(", ")} WHERE id = ?`, values);
}

// The active departments of the campus for a department dropdown: [{ id, name }].
export async function listDepartmentChoices(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT d.id, d.name FROM departments d JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1 ORDER BY d.name LIMIT ${LIST_LIMIT}`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

// The active specialities of the campus for a speciality dropdown: [{ id, name }].
export async function listSpecialityChoices(campusId, conn = db) {
  const [rows] = await conn.execute(`SELECT id, name FROM specialities WHERE campus_id = ? AND is_active = 1 ORDER BY name LIMIT ${LIST_LIMIT}`, [campusId]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

// A speciality of this campus, for the service to check a chosen one: { id, isActive } or null.
export async function getSpecialityOfCampus(campusId, id, conn = db) {
  const [rows] = await conn.execute("SELECT id, is_active FROM specialities WHERE campus_id = ? AND id = ? LIMIT 1", [campusId, id]);
  return rows[0] ? { id: Number(rows[0].id), isActive: Boolean(Number(rows[0].is_active)) } : null;
}

// A department of this campus, for the service to check a chosen one: { id, isActive } or null.
export async function getDepartmentOfCampus(campusId, id, conn = db) {
  const [rows] = await conn.execute(
    "SELECT d.id, d.is_active FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.id = ? LIMIT 1",
    [campusId, id],
  );
  return rows[0] ? { id: Number(rows[0].id), isActive: Boolean(Number(rows[0].is_active)) } : null;
}
