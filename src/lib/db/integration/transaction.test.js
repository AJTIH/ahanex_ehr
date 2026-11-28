import { afterAll, describe, expect, it } from "vitest";
import { withTransaction } from "@/lib/db/transaction";
import { closePool, one, unique } from "../../../../test-support/integration-db.js";

afterAll(closePool);

const countRole = async (code) => Number((await one("SELECT COUNT(*) AS n FROM roles WHERE code = ?", [code])).n);
const countAudit = async (summary) => Number((await one("SELECT COUNT(*) AS n FROM audit_events WHERE summary = ?", [summary])).n);

// CLAUDE.md rule 5/6: multi-step writes and their audit row commit together or not at all.
describe("withTransaction on MySQL", () => {
  it("commits every step together", async () => {
    const code = unique("TX_OK");
    await withTransaction(async (conn) => {
      await conn.execute("INSERT INTO roles (code, name) VALUES (?, 'tx ok')", [code]);
      await conn.execute(
        "INSERT INTO audit_events (event_type, entity_type, summary) VALUES ('CREATE', 'roles', ?)",
        [code],
      );
    });
    expect(await countRole(code)).toBe(1);
    expect(await countAudit(code)).toBe(1);
  });

  it("rolls back the business row AND the audit row when a later step fails", async () => {
    const code = unique("TX_FAIL");
    await expect(
      withTransaction(async (conn) => {
        await conn.execute("INSERT INTO roles (code, name) VALUES (?, 'tx fail')", [code]);
        await conn.execute(
          "INSERT INTO audit_events (event_type, entity_type, summary) VALUES ('CREATE', 'roles', ?)",
          [code],
        );
        throw new Error("third step failed");
      }),
    ).rejects.toThrow("third step failed");
    expect(await countRole(code)).toBe(0);
    expect(await countAudit(code)).toBe(0);
  });

  it("rolls back on a database error (duplicate key) and surfaces it", async () => {
    const code = unique("TX_DUP");
    await expect(
      withTransaction(async (conn) => {
        await conn.execute("INSERT INTO roles (code, name) VALUES (?, 'first')", [code]);
        await conn.execute("INSERT INTO roles (code, name) VALUES (?, 'second')", [code]);
      }),
    ).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect(await countRole(code)).toBe(0);
  });

  it("returns the connection to the pool even after failures", async () => {
    for (let i = 0; i < 25; i += 1) {
      await withTransaction(async () => {
        throw new Error("x");
      }).catch(() => {});
    }
    // The pool has 20 connections: leaking one per failure would hang here.
    await expect(withTransaction(async (conn) => (await conn.query("SELECT 1 AS ok"))[0][0].ok)).resolves.toBe(1);
  });
});
