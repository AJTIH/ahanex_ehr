import { describe, expect, it } from "vitest";
import { batchSchema } from "../validations/service-validation.js";

const REQUEST = "3f1c9f0e-5b0a-4d5c-9a52-0e0c2f6a1b11";
const row = (extra = {}) => ({ procedureId: "8", quantity: "2", rate: "500", ...extra });
const batch = (extra = {}) => ({ requestId: REQUEST, rows: [row()], ...extra });
const issues = (input) => {
  const r = batchSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("service entry grid validation", () => {
  it("reads a normal save: ids and money from text, blank optional values as none", () => {
    const data = batchSchema.parse(batch({ rows: [row({ orderId: "5", doctorId: "3", discountPercent: "", discountReason: "" })] }));
    expect(data.rows[0]).toMatchObject({ orderId: 5, procedureId: 8, quantity: 2, rate: "500.00", doctorId: 3, discountPercent: null, discountReason: null, performedDate: null });
    expect(data.entryDate).toBeNull();
  });

  it("needs 1 to 30 rows", () => {
    expect(issues(batch({ rows: [] }))).toEqual(["rows: Add at least one service."]);
    expect(issues(batch({ rows: Array.from({ length: 31 }, () => row()) }))[0]).toMatch(/At most 30/);
    expect(issues(batch({ rows: Array.from({ length: 30 }, () => row()) }))).toEqual([]);
  });

  it("refuses a bad quantity, rate or service, naming the row", () => {
    expect(issues(batch({ rows: [row({ quantity: "0" })] }))[0]).toMatch(/^rows\.0\.quantity/);
    expect(issues(batch({ rows: [row(), row({ quantity: "100" })] }))[0]).toMatch(/^rows\.1\.quantity/);
    expect(issues(batch({ rows: [row({ rate: "abc" })] }))[0]).toMatch(/^rows\.0\.rate/);
    expect(issues(batch({ rows: [row({ procedureId: "" })] }))[0]).toMatch(/^rows\.0\.procedureId/);
  });

  it("an order can be in the entry once only (review focus 2)", () => {
    expect(issues(batch({ rows: [row({ orderId: 5 }), row({ orderId: "5" })] }))).toEqual(["rows.1.orderId: That order is already in this entry."]);
    expect(issues(batch({ rows: [row({ orderId: 5 }), row({ orderId: 6 })] }))).toEqual([]);
  });

  it("a discount needs a reason, stays within 0 to 100 and 2 decimals, and 0 means none (review focus 3)", () => {
    expect(issues(batch({ rows: [row({ discountPercent: "10" })] }))).toEqual(["rows.0.discountReason: Give the reason for the discount."]);
    expect(issues(batch({ rows: [row({ discountPercent: "10", discountReason: "Staff patient" })] }))).toEqual([]);
    expect(issues(batch({ rows: [row({ discountPercent: "101", discountReason: "x" })] }))[0]).toMatch(/cannot be above 100/);
    expect(issues(batch({ rows: [row({ discountPercent: "12.345", discountReason: "x" })] }))[0]).toMatch(/discount percent/);
    expect(batchSchema.parse(batch({ rows: [row({ discountPercent: "0" })] })).rows[0].discountPercent).toBeNull();
  });

  it("the entry date and time come together, and so do a row's", () => {
    expect(issues(batch({ entryDate: "2026-12-06" }))[0]).toMatch(/^entryTime/);
    expect(issues(batch({ entryTime: "10:30" }))[0]).toMatch(/^entryDate/);
    expect(issues(batch({ entryDate: "2026-12-06", entryTime: "10:30" }))).toEqual([]);
    expect(issues(batch({ rows: [row({ performedDate: "2026-12-06" })] }))[0]).toMatch(/^rows\.0\.performedTime/);
    expect(issues(batch({ rows: [row({ performedTime: "10:30" })] }))[0]).toMatch(/^rows\.0\.performedDate/);
  });

  it("needs the one-time request id of the form", () => {
    expect(issues({ rows: [row()] })[0]).toMatch(/^requestId/);
    expect(issues(batch({ requestId: "not-a-uuid" }))[0]).toMatch(/^requestId/);
  });
});
