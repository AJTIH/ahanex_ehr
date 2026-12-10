import { describe, expect, it } from "vitest";
import { settleSchema } from "../validations/discharge-bill-validation.js";

const base = { requestId: "11111111-1111-4111-8111-111111111111", expectedNet: "1000" };
const parse = (extra) => settleSchema.safeParse({ ...base, ...extra });

describe("settleSchema", () => {
  it("accepts a bill with nothing else, and normalises the amounts", () => {
    expect(parse({}).data).toEqual({ requestId: base.requestId, expectedNet: "1000.00", discount: null, useDeposit: null, payment: null });
    expect(parse({ expectedNet: "0", useDeposit: "50" }).data).toMatchObject({ expectedNet: "0.00", useDeposit: "50.00" });
  });

  it("refuses zero amounts, a discount without a reason and a card payment without its number", () => {
    expect(parse({ useDeposit: "0" }).success).toBe(false);
    expect(parse({ discount: { amount: "10" } }).success).toBe(false);
    expect(parse({ payment: { amount: "10", mode: "CARD" } }).success).toBe(false);
    expect(parse({ payment: { amount: "10", mode: "CASH" } }).success).toBe(true);
  });

  it("needs a request id and the figure that was on screen", () => {
    expect(parse({ requestId: "x" }).success).toBe(false);
    expect(parse({ expectedNet: "" }).success).toBe(false);
  });
});
