// BIS-1 connectivity check: opens a READ-ONLY session to the production Oracle EHR and reports the
// server version and round-trip time. It never writes — every statement goes through the SELECT-only
// guard in a READ ONLY transaction (src/lib/bis/oracle-readonly.js).
// Usage: npm run bis:oracle-test (reads ORACLE_* from .env). Runs under node, never inside a web request.
import "dotenv/config";
import { describeOracleConfig, loadOracleConfig } from "../src/lib/bis/oracle-config.js";
import { withOracleReadOnly } from "../src/lib/bis/oracle-readonly.js";

try {
  console.log("Oracle settings:", describeOracleConfig(loadOracleConfig()));

  const started = Date.now();
  await withOracleReadOnly(async ({ query, serverVersion, thin }) => {
    const rows = await query("SELECT SYS_CONTEXT('USERENV', 'SESSION_USER') AS SESSION_USER FROM DUAL");
    console.log("Connected (read-only).");
    console.log(`  Server version : ${serverVersion}`);
    console.log(`  Session user   : ${rows[0].SESSION_USER}`);
    console.log(`  Client mode    : ${thin ? "thin" : "thick"}`);
    console.log(`  Round trip     : ${Date.now() - started} ms`);
  });
} catch (error) {
  console.error("FAILED:", error.message?.split("\n")[0] ?? error);
  process.exitCode = 1;
}
