import "server-only";
import mysql from "mysql2/promise";
import { GENERIC_SOURCE_ERROR, PUNCH_BATCH_SIZE } from "@/features/attendance/constants/attendance-constants";

// The ONLY door to the ZK software's database (ZKBio Time, MySQL). Ahanex never writes there:
//   - every connection runs SET SESSION TRANSACTION READ ONLY;
//   - every statement is built in this file from constants and passes assertSelectOnly();
//   - the table name comes from .env and must be a plain identifier.
// Credentials come only from .env (ZK_DB_*), are never logged, and never appear in an error message (the original error is kept in `cause`).
// Only the punch worker builds a reader from it; the sync service imports isZkConfigured() (a yes / no, never a value).

const TABLE_NAME = /^[A-Za-z0-9_]+$/;
const ROW_COLUMNS = "id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias, area_alias";
const FIRST_ID_TIMEOUT_MS = 120_000; // the first-import query scans the table once

// -> { host, port, user, password, database, table }. Throws "ZK_NOT_CONFIGURED" (no values in the message) when something is missing.
export function zkConfigFromEnv(env = process.env) {
  const host = (env.ZK_DB_HOST ?? "").trim();
  const user = (env.ZK_DB_USER ?? "").trim();
  const password = env.ZK_DB_PASSWORD ?? "";
  const database = (env.ZK_DB_NAME ?? "").trim();
  if (!host || !user || !password || !database) throw new Error("ZK_NOT_CONFIGURED");
  const table = (env.ZK_PUNCH_TABLE ?? "").trim() || "iclock_transaction";
  if (!TABLE_NAME.test(table)) throw new Error("ZK_NOT_CONFIGURED");
  const port = Number.parseInt(env.ZK_DB_PORT ?? "", 10);
  return { host, port: Number.isInteger(port) && port > 0 ? port : 3306, user, password, database, table };
}

// Whether the ZK settings are present, without throwing (the status page says "Not configured").
export function isZkConfigured(env = process.env) {
  try {
    zkConfigFromEnv(env);
    return true;
  } catch {
    return false;
  }
}

// A statement must be one SELECT. (The READ ONLY session is the second lock; the account's rights are the third.)
export function assertSelectOnly(sql) {
  const text = String(sql ?? "").trim();
  if (!/^select\b/i.test(text) || text.includes(";")) throw new Error("The ZK database may only be read with a single SELECT.");
}

const failed = (cause) => Object.assign(new Error(GENERIC_SOURCE_ERROR), { cause });
const wholeId = (value) => Number(value);

// -> { readAfter, firstIdAtOrAfter, maxId, ping, close }
export function createZkReader(config) {
  if (!TABLE_NAME.test(config.table)) throw new Error("ZK_NOT_CONFIGURED");
  const table = `\`${config.table}\``;
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: 2,
    connectTimeout: 10_000,
    dateStrings: true, // punch_time arrives as text: no time zone conversion by the driver
    waitForConnections: true,
  });
  pool.pool.on("connection", (connection) => connection.query("SET SESSION TRANSACTION READ ONLY"));

  async function select(sql, params = [], timeout) {
    assertSelectOnly(sql);
    try {
      const [rows] = await pool.query({ sql, values: params, timeout });
      return rows;
    } catch (error) {
      throw failed(error);
    }
  }

  return {
    // The rows after `lastId`, in id order, at most `limit` (1 to 5000).
    async readAfter(lastId, limit = PUNCH_BATCH_SIZE) {
      const size = Math.min(Math.max(Math.trunc(Number(limit)) || 1, 1), PUNCH_BATCH_SIZE);
      return select(`SELECT ${ROW_COLUMNS} FROM ${table} WHERE id > ? ORDER BY id LIMIT ${size}`, [wholeId(lastId)]);
    },
    // The first id uploaded on or after a local day ("YYYY-MM-DD"); null when there is none. One scan: used once, on the first import.
    async firstIdAtOrAfter(localDate) {
      const rows = await select(`SELECT MIN(id) AS id FROM ${table} WHERE upload_time >= ?`, [localDate], FIRST_ID_TIMEOUT_MS);
      return rows[0]?.id === null || rows[0]?.id === undefined ? null : wholeId(rows[0].id);
    },
    async maxId() {
      const rows = await select(`SELECT COALESCE(MAX(id), 0) AS id FROM ${table}`);
      return wholeId(rows[0].id);
    },
    async ping() {
      await select("SELECT 1 AS ok");
      return true;
    },
    async close() {
      await pool.end();
    },
  };
}
