// READ-ONLY guard for the production Oracle EHR. CHAMS may only READ from Oracle: never insert,
// update, delete, merge, change structure, lock rows, call procedures or commit anything.
// Every statement sent to Oracle must pass assertReadOnlySql() first (oracle-readonly.js does this
// for you). Pure string checks, no driver import, so it can be used and tested anywhere.
//
// This is a safety net, not the only control: the Oracle account itself must also hold SELECT
// privileges on the approved views only (bis-architecture.md §2, §5).

const FORBIDDEN_WORDS = [
  "insert", "update", "delete", "merge", "upsert",
  "drop", "alter", "create", "truncate", "rename", "comment",
  "grant", "revoke", "audit", "noaudit", "flashback", "purge",
  "lock", "commit", "rollback", "savepoint", "set",
  "call", "exec", "execute", "begin", "declare",
];

// Packages that read or write outside the query (files, network, jobs, scheduler, locks).
const FORBIDDEN_PREFIXES = /\b(dbms_|utl_|sys\.)/i;

// Removes comments, string literals and quoted identifiers so keywords inside data are not
// mistaken for statements (and a keyword hidden in a comment is not missed).
function stripNoise(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"[^"]*"/g, '""');
}

// Throws unless `sql` is a single plain SELECT (or WITH … SELECT). Returns the trimmed statement.
export function assertReadOnlySql(sql) {
  if (typeof sql !== "string" || !sql.trim()) throw new Error("Oracle read-only guard: empty statement.");

  const cleaned = stripNoise(sql).trim();

  if (cleaned.includes(";")) {
    throw new Error("Oracle read-only guard: one statement at a time, without a semicolon.");
  }
  if (!/^(select|with)\b/i.test(cleaned)) {
    throw new Error("Oracle read-only guard: only SELECT statements are allowed.");
  }
  if (/\bfor\s+update\b/i.test(cleaned)) {
    throw new Error("Oracle read-only guard: SELECT … FOR UPDATE locks rows and is not allowed.");
  }
  if (FORBIDDEN_PREFIXES.test(cleaned)) {
    throw new Error("Oracle read-only guard: DBMS_*, UTL_* and SYS.* calls are not allowed.");
  }
  for (const word of FORBIDDEN_WORDS) {
    if (new RegExp(`\\b${word}\\b`, "i").test(cleaned)) {
      throw new Error(`Oracle read-only guard: "${word.toUpperCase()}" is not allowed.`);
    }
  }
  return sql.trim();
}
