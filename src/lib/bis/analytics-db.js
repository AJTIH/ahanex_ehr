import mysql from "mysql2/promise";

// Connection pool for the BIS ANALYTICS database — a separate MySQL database (default `chams_bis`)
// that holds data fetched from Oracle plus the ETL tracking tables (bis-architecture.md §4). The
// operational database pool lives in src/lib/db/mysql.js; the two are never mixed in one query.
// Plain module (no `server-only`, no "@/" alias) so worker/ can import it under node. Host/port/user/
// password fall back to the operational DB_* values.
const env = process.env;

export const ANALYTICS_DB_NAME = env.BIS_DB_NAME || "chams_bis";

export const analyticsConnectionOptions = {
  host: env.BIS_DB_HOST || env.DB_HOST,
  port: Number(env.BIS_DB_PORT || env.DB_PORT || 3306),
  user: env.BIS_DB_USER || env.DB_USER,
  password: env.BIS_DB_PASSWORD || env.DB_PASSWORD,
};

function createPool() {
  return mysql.createPool({
    ...analyticsConnectionOptions,
    database: ANALYTICS_DB_NAME,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    decimalNumbers: false, // DECIMAL stays a string — money is never a float
    timezone: "Z",
    dateStrings: false,
  });
}

function createPoolWithUtcSessions() {
  const pool = createPool();
  // DEFAULT CURRENT_TIMESTAMP columns use the MySQL session time zone; pin every connection to UTC so all
  // stored instants are UTC (rule 10) whatever the server's own zone is.
  pool.pool.on("connection", (connection) => connection.query("SET time_zone = '+00:00'"));
  return pool;
}

export const analyticsDb = (globalThis.__chamsBisPool ??= createPoolWithUtcSessions());
