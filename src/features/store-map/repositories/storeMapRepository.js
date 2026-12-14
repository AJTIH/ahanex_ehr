import "server-only";
import { db } from "@/lib/db/mysql";
import { STORE_MODULES } from "@/features/inventory/constants/inventory-constants";

// SQL only. A department belongs to a campus through its organization (there is no departments.campus_id), so every
// query joins organizations and filters on organizations.campus_id. Lists are tiny (a few modules x a few stores).

const flag = (v) => Boolean(Number(v));

export async function listMap(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT m.id, m.module_code, m.department_id, d.name AS department_name, m.is_default
       FROM store_module_map m
       JOIN departments d ON d.id = m.department_id
       JOIN organizations o ON o.id = d.organization_id AND o.campus_id = m.campus_id
      WHERE m.campus_id = ?
      ORDER BY m.module_code, m.is_default DESC, d.name
      LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), moduleCode: r.module_code, departmentId: Number(r.department_id), departmentName: r.department_name, isDefault: flag(r.is_default) }));
}

// The rows of one module, for resolveDepartment: `usable` is true only while the department is an active store (d.is_active = 1 AND
// d.is_store = 1). Pharmacy is NOT required here: the PHARMACY -> Main store row seeded by migration 0146 must keep working until it is re-mapped.
export async function listModuleStores(campusId, moduleCode, conn = db) {
  const [rows] = await conn.execute(
    `SELECT m.department_id, d.name AS department_name, m.is_default, (d.is_active = 1 AND d.is_store = 1) AS usable
       FROM store_module_map m
       JOIN departments d ON d.id = m.department_id
       JOIN organizations o ON o.id = d.organization_id AND o.campus_id = m.campus_id
      WHERE m.campus_id = ? AND m.module_code = ?
      ORDER BY m.is_default DESC, d.name
      LIMIT 500`,
    [campusId, moduleCode],
  );
  return rows.map((r) => ({ departmentId: Number(r.department_id), departmentName: r.department_name, isDefault: flag(r.is_default), usable: flag(r.usable) }));
}

// Active stores of the campus a module may use; pharmacies only when the module needs one.
export async function listDepartmentsForModule(campusId, moduleCode, conn = db) {
  const pharmacyOnly = STORE_MODULES[moduleCode]?.needsPharmacy ? "AND d.is_pharmacy = 1" : "";
  const [rows] = await conn.execute(
    `SELECT d.id, d.name
       FROM departments d
       JOIN organizations o ON o.id = d.organization_id
      WHERE o.campus_id = ? AND d.is_active = 1 AND d.is_store = 1 ${pharmacyOnly}
      ORDER BY d.name
      LIMIT 500`,
    [campusId],
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

export async function deleteModuleRows(campusId, moduleCode, conn = db) {
  await conn.execute("DELETE FROM store_module_map WHERE campus_id = ? AND module_code = ?", [campusId, moduleCode]);
}

export async function insertRow({ campusId, moduleCode, departmentId, isDefault, createdBy }, conn = db) {
  await conn.execute("INSERT INTO store_module_map (campus_id, module_code, department_id, is_default, created_by) VALUES (?, ?, ?, ?, ?)", [
    campusId,
    moduleCode,
    departmentId,
    isDefault ? 1 : 0,
    createdBy,
  ]);
}
