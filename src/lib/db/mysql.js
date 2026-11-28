import "server-only";
import mysql from "mysql2/promise";

// One pool per server process (survives Next.js dev hot reloads via globalThis).
// decimalNumbers:false keeps DECIMAL values as strings — money/quantities are never floats.
function createPool() {
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 20,
    queueLimit: 0,
    decimalNumbers: false,
    timezone: "Z",
    dateStrings: false,
  });
  // DEFAULT CURRENT_TIMESTAMP / NOW() use the MySQL session time zone; pin every connection to UTC so all stored
  // instants are UTC (rule 10) whatever the server's own zone is. Same approach as the BIS analytics pool.
  pool.pool.on("connection", (connection) => connection.query("SET time_zone = '+00:00'"));
  return pool;
}

export const db = (globalThis.__iasDbPool ??= createPool());
