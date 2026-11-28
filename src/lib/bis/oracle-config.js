import { z } from "zod";

// Oracle EHR connection settings for the BIS extraction (doc/architecture/bis-architecture.md).
// Server / worker only: the password lives in the environment and must never reach client
// JavaScript or a log line. Plain module (no `server-only`, no "@/" alias) so the worker scripts in
// worker/ can import it directly under node.
//
// The EHR is Oracle 11g — node-oracledb's default "thin" mode needs Oracle 12.1+, so connecting needs
// THICK mode with an Oracle Instant Client (19.x supports DB 11.2): set ORACLE_CLIENT_LIB_DIR.
// Confirmed release: Oracle Database 11g 11.2.0.4.0 (64-bit, Linux) — open-questions.md B9.

const optional = (schema) => z.preprocess((v) => (v === "" || v == null ? undefined : v), schema.optional());

const schema = z
  .object({
    ORACLE_HOST: optional(z.string().trim().min(1)),
    ORACLE_PORT: optional(z.coerce.number().int().min(1).max(65535)).default(1521),
    ORACLE_SERVICE_NAME: optional(z.string().trim().min(1)),
    ORACLE_SID: optional(z.string().trim().min(1)),
    // Full EZConnect string or TNS descriptor; overrides host/port/service when set.
    ORACLE_CONNECT_STRING: optional(z.string().trim().min(1)),
    ORACLE_USER: z.string({ error: "ORACLE_USER is required" }).trim().min(1, "ORACLE_USER is required"),
    ORACLE_PASSWORD: z.string({ error: "ORACLE_PASSWORD is required" }).min(1, "ORACLE_PASSWORD is required"),
    ORACLE_CLIENT_LIB_DIR: optional(z.string().trim().min(1)),
    // Per-call ceiling so a slow query can never hold the EHR (bis-architecture.md §1).
    ORACLE_CALL_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(600000)).default(60000),
  })
  .superRefine((env, ctx) => {
    if (env.ORACLE_CONNECT_STRING) return;
    if (!env.ORACLE_HOST) ctx.addIssue({ code: "custom", path: ["ORACLE_HOST"], message: "ORACLE_HOST is required (or set ORACLE_CONNECT_STRING)" });
    if (!env.ORACLE_SERVICE_NAME && !env.ORACLE_SID) {
      ctx.addIssue({ code: "custom", path: ["ORACLE_SERVICE_NAME"], message: "Set ORACLE_SERVICE_NAME or ORACLE_SID (or ORACLE_CONNECT_STRING)" });
    }
  });

function buildConnectString(env) {
  if (env.ORACLE_CONNECT_STRING) return env.ORACLE_CONNECT_STRING;
  if (env.ORACLE_SERVICE_NAME) return `${env.ORACLE_HOST}:${env.ORACLE_PORT}/${env.ORACLE_SERVICE_NAME}`;
  // 11g databases are often addressed by SID, which EZConnect cannot express.
  return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${env.ORACLE_HOST})(PORT=${env.ORACLE_PORT}))(CONNECT_DATA=(SID=${env.ORACLE_SID})))`;
}

// Returns { user, password, connectString, clientLibDir, callTimeoutMs } or throws an Error that
// lists the missing/invalid variable NAMES only — never their values.
export function loadOracleConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`);
    throw new Error(`Oracle configuration is incomplete — ${problems.join("; ")}`);
  }
  const e = parsed.data;
  return {
    user: e.ORACLE_USER,
    password: e.ORACLE_PASSWORD,
    connectString: buildConnectString(e),
    clientLibDir: e.ORACLE_CLIENT_LIB_DIR ?? null,
    callTimeoutMs: e.ORACLE_CALL_TIMEOUT_MS,
  };
}

// Safe-to-print summary: no password, and the connect string is reduced to its target.
export function describeOracleConfig(config) {
  return {
    user: config.user,
    target: config.connectString.replace(/\s+/g, ""),
    mode: config.clientLibDir ? "thick (Oracle Instant Client)" : "thin (Oracle 12.1+ only)",
    callTimeoutMs: config.callTimeoutMs,
  };
}
