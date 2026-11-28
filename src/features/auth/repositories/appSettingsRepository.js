import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One row per setting key.

export async function getSetting(key, conn = db) {
  const [rows] = await conn.execute("SELECT setting_value FROM app_settings WHERE setting_key = ?", [key]);
  return rows[0]?.setting_value ?? null;
}

export async function upsertSetting({ key, value, updatedBy }, conn = db) {
  await conn.execute(
    `INSERT INTO app_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
    [key, String(value), updatedBy ?? null],
  );
}
