// DESTRUCTIVE: deletes EVERY approval workflow (definitions, versions, stages, approvers) AND every approval request made from them
// (stages, assignments, actions, executions). Nothing is seeded: workflows are created under Approval workflows (plan-approval-workflow-v2.md).
// Delegations and signatures are kept. audit_events rows are append-only and are not touched.
// Usage: node database/reset-approval-workflows.js --yes     (refuses to run without --yes)
import "dotenv/config";
import mysql from "mysql2/promise";

if (!process.argv.includes("--yes")) {
  console.error("This deletes ALL approval workflows and requests. Re-run with --yes to confirm.");
  process.exit(1);
}

const env = process.env;
const conn = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
await conn.query("SET time_zone = '+00:00'");

// Children first (foreign keys).
const TABLES = [
  "approval_actions", "approval_executions", "approval_assignments", "approval_request_stages", "approval_requests",
  "approval_stage_approvers", "approval_workflow_stages", "approval_workflow_versions", "approval_workflow_departments", "approval_workflows",
];

try {
  await conn.beginTransaction();
  for (const table of TABLES) {
    const [result] = await conn.query(`DELETE FROM ${table}`);
    console.log(`${table}: ${result.affectedRows} row(s) deleted`);
  }
  await conn.commit();
  console.log("Done. Create the workflows under Approval workflows.");
} catch (error) {
  await conn.rollback();
  console.error("Reset failed, nothing changed:", error.sqlMessage || error.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
