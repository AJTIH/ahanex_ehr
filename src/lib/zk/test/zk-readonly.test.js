import { describe, expect, it } from "vitest";
import { assertSelectOnly, isZkConfigured, zkConfigFromEnv } from "../zk-readonly";

const ENV = { ZK_DB_HOST: "zk.example", ZK_DB_PORT: "3306", ZK_DB_USER: "ro", ZK_DB_PASSWORD: "S3cret-Pass-Word", ZK_DB_NAME: "zkdb", ZK_PUNCH_TABLE: "iclock_transaction" };

describe("zkConfigFromEnv", () => {
  it("returns the settings", () => {
    expect(zkConfigFromEnv(ENV)).toEqual({ host: "zk.example", port: 3306, user: "ro", password: "S3cret-Pass-Word", database: "zkdb", table: "iclock_transaction" });
  });

  it("defaults the table and the port", () => {
    const { ZK_PUNCH_TABLE, ZK_DB_PORT, ...rest } = ENV;
    expect(zkConfigFromEnv(rest)).toMatchObject({ table: "iclock_transaction", port: 3306 });
    expect(ZK_PUNCH_TABLE && ZK_DB_PORT).toBeTruthy();
    expect(zkConfigFromEnv({ ...ENV, ZK_DB_PORT: "abc" }).port).toBe(3306);
    expect(zkConfigFromEnv({ ...ENV, ZK_DB_PORT: "3307" }).port).toBe(3307);
  });

  it.each(["ZK_DB_HOST", "ZK_DB_USER", "ZK_DB_PASSWORD", "ZK_DB_NAME"])("throws ZK_NOT_CONFIGURED when %s is missing or blank", (key) => {
    expect(() => zkConfigFromEnv({ ...ENV, [key]: "" })).toThrow("ZK_NOT_CONFIGURED");
    expect(() => zkConfigFromEnv({ ...ENV, [key]: undefined })).toThrow("ZK_NOT_CONFIGURED");
  });

  it.each(["punch table", "a.b", "t;DROP", "t`x", "t-x", "../t"])("refuses the table name %j", (table) => {
    expect(() => zkConfigFromEnv({ ...ENV, ZK_PUNCH_TABLE: table })).toThrow("ZK_NOT_CONFIGURED");
  });

  it("no message ever contains the password, the user or the host", () => {
    for (const bad of [{ ...ENV, ZK_DB_NAME: "" }, { ...ENV, ZK_PUNCH_TABLE: "a b" }, { ...ENV, ZK_DB_USER: "" }]) {
      try {
        zkConfigFromEnv(bad);
      } catch (error) {
        expect(error.message).not.toMatch(/S3cret|zk\.example|ro\b/);
      }
    }
  });
});

describe("isZkConfigured", () => {
  it("is true with all settings and false without, and never throws", () => {
    expect(isZkConfigured(ENV)).toBe(true);
    expect(isZkConfigured({})).toBe(false);
    expect(isZkConfigured({ ...ENV, ZK_DB_PASSWORD: "" })).toBe(false);
  });
});

describe("assertSelectOnly", () => {
  it("accepts one SELECT, in any case, with leading space", () => {
    expect(() => assertSelectOnly("SELECT 1")).not.toThrow();
    expect(() => assertSelectOnly("  select id FROM t WHERE id > ?")).not.toThrow();
    expect(() => assertSelectOnly("SELECT\nid FROM t")).not.toThrow();
  });

  it.each([
    "INSERT INTO t VALUES (1)",
    "UPDATE t SET a = 1",
    "DELETE FROM t",
    "DROP TABLE t",
    "CALL p()",
    "SET @a = 1",
    "TRUNCATE t",
    "SELECT 1; DELETE FROM t",
    "SELECT 1;",
    "",
    "   ",
    "(SELECT 1)",
    "WITH x AS (SELECT 1) DELETE FROM t",
    "SELECTION",
  ])("refuses %j", (sql) => {
    expect(() => assertSelectOnly(sql)).toThrow();
  });
});
