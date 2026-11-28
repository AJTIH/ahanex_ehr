import { describe, expect, it } from "vitest";
import { assertReadOnlySql } from "@/lib/bis/oracle-sql-guard";

// The Oracle EHR is PRODUCTION and strictly read-only (CLAUDE.md rule 14). This guard is the
// code-level line of defence; every statement it lets through must be a plain SELECT.
describe("assertReadOnlySql", () => {
  it.each([
    "SELECT 1 FROM DUAL",
    "  select item_code, item_name from pharmacy_items where rownum <= 10  ",
    "WITH s AS (SELECT * FROM sales) SELECT COUNT(*) FROM s",
    "SELECT ROW_NUMBER() OVER (ORDER BY bill_date) rn FROM bills",
    // Keywords inside literals, quoted identifiers and comments are data, not statements.
    "SELECT 'please update and delete later' AS note FROM DUAL",
    'SELECT "UPDATE" FROM audit_view',
    "SELECT 1 /* never: delete from bills */ FROM DUAL",
    "SELECT 1 FROM DUAL -- drop table x",
  ])("allows a plain read: %s", (sql) => {
    expect(assertReadOnlySql(sql)).toBe(sql.trim());
  });

  it.each([
    ["INSERT INTO bills VALUES (1)", /only SELECT/],
    ["UPDATE bills SET amount = 0", /only SELECT/],
    ["DELETE FROM bills", /only SELECT/],
    ["MERGE INTO bills b USING x ON (1=1) WHEN MATCHED THEN UPDATE SET b.a = 1", /only SELECT/],
    ["TRUNCATE TABLE bills", /only SELECT/],
    ["DROP TABLE bills", /only SELECT/],
    ["ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY'", /only SELECT/],
    ["BEGIN NULL; END", /semicolon/],
    ["SELECT 1 FROM DUAL; DELETE FROM bills", /semicolon/],
    ["SELECT * FROM bills FOR UPDATE", /FOR UPDATE/],
    ["SELECT * FROM bills FOR\n  UPDATE NOWAIT", /FOR UPDATE/],
    ["SELECT dbms_pipe.receive_message('x') FROM DUAL", /DBMS_/],
    ["SELECT utl_http.request('http://x') FROM DUAL", /DBMS_/],
    ["SELECT * FROM sys.user$", /DBMS_/],
    ["WITH x AS (SELECT 1 FROM DUAL) DELETE FROM bills", /DELETE/],
    ["SELECT * FROM bills /* */ WHERE 1=1 AND lock_flag = 1 OR 1 = (SELECT 1 FROM DUAL) FOR UPDATE", /FOR UPDATE/],
  ])("refuses a write or unsafe statement: %s", (sql, message) => {
    expect(() => assertReadOnlySql(sql)).toThrow(message);
  });

  it("refuses a forbidden keyword used as a bare word anywhere in a SELECT", () => {
    expect(() => assertReadOnlySql("SELECT * FROM bills WHERE x IN (SELECT 1 FROM DUAL) CALL foo")).toThrow(/CALL/);
    expect(() => assertReadOnlySql("SELECT 1 FROM DUAL WHERE EXISTS (SELECT 1 FROM t) AND commit = 1")).toThrow(/COMMIT/);
  });

  it("does not let a comment hide a write", () => {
    expect(() => assertReadOnlySql("/* SELECT */ DELETE FROM bills")).toThrow(/only SELECT/);
  });

  it.each([undefined, null, "", "   ", 42])("refuses an empty or non-string statement: %s", (sql) => {
    expect(() => assertReadOnlySql(sql)).toThrow(/empty statement/);
  });
});
