import oracledb from "oracledb";
import { loadOracleConfig } from "./oracle-config.js";
import { assertReadOnlySql } from "./oracle-sql-guard.js";

// The ONLY way CHAMS talks to the production Oracle EHR, and it is READ ONLY:
//   - every statement must pass the SELECT-only guard (oracle-sql-guard.js);
//   - each query runs inside `SET TRANSACTION READ ONLY` (Oracle itself then refuses any write);
//   - autoCommit is off and nothing is ever committed — the transaction is rolled back (ended) after
//     every query, which for a read-only transaction just releases it;
//   - every call has a time limit so extraction can never hold the EHR.
// Worker / server only. Never import this from client code or a web request path.

let clientInitialised = false;

function initClient(config) {
  if (clientInitialised || !config.clientLibDir) return;
  // Oracle 11g needs thick mode (thin mode supports 12.1+ only).
  oracledb.initOracleClient({ libDir: config.clientLibDir });
  clientInitialised = true;
}

// Opens a connection, hands `{ query, serverVersion }` to `work`, and always closes the connection.
export async function withOracleReadOnly(work, env = process.env) {
  const config = loadOracleConfig(env);
  initClient(config);

  const connection = await oracledb.getConnection({
    user: config.user,
    password: config.password,
    connectString: config.connectString,
  });
  connection.callTimeout = config.callTimeoutMs;

  // Rows come back as objects keyed by column name; no implicit commit, ever.
  const options = { autoCommit: false, outFormat: oracledb.OUT_FORMAT_OBJECT };

  async function query(sql, binds = {}) {
    const statement = assertReadOnlySql(sql);
    try {
      await connection.execute("SET TRANSACTION READ ONLY", [], options);
      const result = await connection.execute(statement, binds, options);
      return result.rows ?? [];
    } finally {
      await connection.rollback().catch(() => {}); // ends the read-only transaction; nothing to undo
    }
  }

  try {
    return await work({ query, serverVersion: connection.oracleServerVersionString, thin: oracledb.thin });
  } finally {
    await connection.close().catch(() => {});
  }
}
