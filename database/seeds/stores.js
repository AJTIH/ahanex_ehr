// The Main store of a campus and the default store map (migrations 0146 / 0147). Migration 0146 only covers campuses that existed when it ran, so a
// new installation gets them here. Idempotent: an existing MAIN department is reused (switched to a store, never renamed) and an existing map row is
// never changed. Needs the organizations (seed.js) to exist; a campus with no organization is skipped and logged.

export const STORE_MAP_MODULES = ["PHARMACY", "IP_MEDICINES", "PURCHASE"];

export async function seedStores(conn, campusId) {
  let [[main]] = await conn.execute(
    "SELECT d.id, d.is_active FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.code = 'MAIN' ORDER BY d.is_active DESC, d.id LIMIT 1",
    [campusId],
  );
  if (main) {
    // An existing MAIN is reused as it is (an active one first). It is never re-activated here: migration 0146 refuses a campus whose MAIN rows
    // are all inactive, and the store map refuses to draw stock from an inactive store, so say so instead.
    if (!Number(main.is_active)) console.log(`Main store: campus ${campusId}'s MAIN department is inactive. Activate it or the store map will refuse it.`);
    await conn.execute("UPDATE departments SET is_store = 1 WHERE id = ? AND is_store = 0", [main.id]);
  } else {
    const [[org]] = await conn.execute("SELECT MIN(id) AS id FROM organizations WHERE campus_id = ? AND is_active = 1", [campusId]);
    if (!org?.id) {
      console.log(`Main store: campus ${campusId} has no active organization, so no Main store was created.`);
      return;
    }
    const [result] = await conn.execute(
      "INSERT INTO departments (organization_id, code, name, is_store, is_active) VALUES (?, 'MAIN', 'Main store', 1, 1)",
      [org.id],
    );
    main = { id: result.insertId };
  }
  for (const moduleCode of STORE_MAP_MODULES) {
    await conn.execute(
      `INSERT INTO store_module_map (campus_id, module_code, department_id, is_default)
       SELECT ?, ?, ?, 1 FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM store_module_map WHERE campus_id = ? AND module_code = ?)`,
      [campusId, moduleCode, main.id, campusId, moduleCode],
    );
  }
}
