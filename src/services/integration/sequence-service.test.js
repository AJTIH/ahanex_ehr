import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sequenceService } from "@/services/sequenceService";
import { withTransaction } from "@/lib/db/transaction";
import { campusId, closePool, unique } from "../../../test-support/integration-db.js";

let CAMPUS;
beforeAll(async () => {
  CAMPUS = await campusId();
});
afterAll(closePool);

const issue = (documentType, prefix) =>
  withTransaction((conn) => sequenceService.nextCode(conn, { campusId: CAMPUS, documentType, prefix }));

// The real table and the real row lock (migration 0022).
describe("sequenceService on MySQL", () => {
  it("issues 1, 2, 3 ... as letters + zero-padded digits (at least 4 characters)", async () => {
    const type = unique("SEQ_A").slice(0, 40);
    expect(await issue(type, "DEP")).toBe("DEP0001");
    expect(await issue(type, "DEP")).toBe("DEP0002");
  });

  it("keeps each document type and each year separate", async () => {
    const a = unique("SEQ_B").slice(0, 40);
    const b = unique("SEQ_C").slice(0, 40);
    await issue(a, "AAA");
    expect(await issue(b, "BBB")).toBe("BBB0001");
    const yearly = await withTransaction((conn) => sequenceService.nextNumber(conn, { campusId: CAMPUS, documentType: a, year: 2026 }));
    expect(yearly).toBe(1);
  });

  it("never hands the same number to two people saving at once", async () => {
    const type = unique("SEQ_D").slice(0, 40);
    const codes = await Promise.all(Array.from({ length: 10 }, () => issue(type, "DEP")));
    expect(new Set(codes).size).toBe(10);
    expect([...codes].sort()[9]).toBe("DEP0010");
  });

  it("gives the number back when the transaction rolls back", async () => {
    const type = unique("SEQ_E").slice(0, 40);
    await expect(
      withTransaction(async (conn) => {
        await sequenceService.nextCode(conn, { campusId: CAMPUS, documentType: type, prefix: "DEP" });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await issue(type, "DEP")).toBe("DEP0001");
  });

  it("refuses to run without a transaction connection", async () => {
    await expect(sequenceService.nextNumber(undefined, { campusId: CAMPUS, documentType: "X" })).rejects.toThrow();
  });
});
