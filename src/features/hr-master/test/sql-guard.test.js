import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";

describe("assertSelectOnly", () => {
  it("accepts a single SELECT or SHOW", () => {
    for (const sql of ["SELECT 1", "SHOW TABLES", "select * from hrm_region -- note", "SELECT 1;", "SELECT create_date, update_user FROM t", "SELECT 'update' AS word"]) {
      expect(() => assertSelectOnly(sql), sql).not.toThrow();
    }
  });

  it("refuses anything that writes, locks, calls or chains statements", () => {
    for (const sql of [
      "UPDATE t SET a = 1",
      "SELECT 1; DROP TABLE t",
      "SELECT * FROM t FOR UPDATE",
      "SELECT * FROM t LOCK IN SHARE MODE",
      "SELECT 1 INTO OUTFILE 'x'",
      "CALL p()",
      "",
      "   ",
      "/* hidden */ DELETE FROM t",
      "SET SESSION TRANSACTION READ WRITE",
      "INSERT INTO t VALUES (1)",
    ]) {
      expect(() => assertSelectOnly(sql), JSON.stringify(sql)).toThrow(/Refused/);
    }
  });
});
