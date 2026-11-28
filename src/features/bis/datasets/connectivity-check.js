// Built-in dataset that proves the whole Oracle -> MySQL pipeline works end to end without touching any
// EHR table: it reads one row from DUAL (read-only) and stores it in stg_connectivity_check.
export const connectivityCheck = {
  code: "connectivity-check",
  label: "Oracle connectivity check",
  description: "Reads one row from Oracle DUAL and stores it — proves fetching works before real EHR tables are mapped.",
  enabled: true,
  mode: "snapshot",
  source: {
    sql: "SELECT TO_CHAR(SYSDATE, 'YYYY-MM-DD HH24:MI:SS') AS CHECKED_AT, SYS_CONTEXT('USERENV', 'DB_NAME') AS SOURCE_DB_NAME FROM DUAL",
  },
  target: { table: "stg_connectivity_check" },
  columns: [
    { source: "CHECKED_AT", target: "checked_at", type: "datetime" },
    { source: "SOURCE_DB_NAME", target: "source_db_name", type: "string" },
  ],
};
