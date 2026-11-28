import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. One row per (setting_key, purpose); purpose "*" is the global value.

export async function listSettings(conn = db) {
  const [rows] = await conn.execute("SELECT setting_key, purpose, setting_value FROM file_settings ORDER BY setting_key, purpose");
  return rows;
}

export async function upsertSetting({ key, purpose, value, updatedBy }, conn = db) {
  await conn.execute(
    `INSERT INTO file_settings (setting_key, purpose, setting_value, updated_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
    [key, purpose, String(value), updatedBy ?? null],
  );
}

export async function deleteSetting({ key, purpose }, conn = db) {
  await conn.execute("DELETE FROM file_settings WHERE setting_key = ? AND purpose = ?", [key, purpose]);
}
