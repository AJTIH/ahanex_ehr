import { describe, expect, it } from "vitest";
import { saleReturnFilterSchema, saveSaleReturnSchema } from "../validations/pharmacy-return-validation.js";
import { paths } from "../constants/pharmacy-constants.js";

const base = {
  saleId: "12",
  returnDate: "2020-01-15",
  reason: "  Wrong medicine  ",
  lines: [{ saleLineId: "5", quantity: "2" }],
  requestId: "123e4567-e89b-42d3-a456-426614174000",
};

describe("saveSaleReturnSchema", () => {
  it("accepts a valid return and trims / coerces", () => {
    const r = saveSaleReturnSchema.safeParse(base);
    expect(r.success).toBe(true);
    expect(r.data.saleId).toBe(12);
    expect(r.data.reason).toBe("Wrong medicine");
    expect(r.data.lines).toEqual([{ saleLineId: 5, quantity: 2 }]);
    expect(r.data.refundNow).toBeNull();
  });

  it("refuses a future or impossible date", () => {
    expect(saveSaleReturnSchema.safeParse({ ...base, returnDate: "2999-01-01" }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, returnDate: "2020-02-30" }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, returnDate: "15/01/2020" }).success).toBe(false);
  });

  it("needs a reason of at least 3 characters (after trimming) and at most 250", () => {
    expect(saveSaleReturnSchema.safeParse({ ...base, reason: " ab " }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, reason: "abc" }).success).toBe(true);
    expect(saveSaleReturnSchema.safeParse({ ...base, reason: "x".repeat(251) }).success).toBe(false);
  });

  it("needs at least one line, a whole quantity above 0, and no sale line twice", () => {
    expect(saveSaleReturnSchema.safeParse({ ...base, lines: [] }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, lines: [{ saleLineId: 5, quantity: 0 }] }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, lines: [{ saleLineId: 5, quantity: 1.5 }] }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, lines: [{ saleLineId: 5, quantity: 1 }, { saleLineId: "5", quantity: 2 }] }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, lines: [{ saleLineId: 5, quantity: 1 }, { saleLineId: 6, quantity: 2 }] }).success).toBe(true);
  });

  it("needs a request id that is a uuid", () => {
    expect(saveSaleReturnSchema.safeParse({ ...base, requestId: "nope" }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, requestId: undefined }).success).toBe(false);
  });

  it("refund now: cash needs no reference, UPI needs one, an unknown mode is refused", () => {
    expect(saveSaleReturnSchema.safeParse({ ...base, refundNow: { mode: "CASH" } }).data.refundNow).toEqual({ mode: "CASH", reference: null });
    expect(saveSaleReturnSchema.safeParse({ ...base, refundNow: { mode: "UPI" } }).success).toBe(false);
    expect(saveSaleReturnSchema.safeParse({ ...base, refundNow: { mode: "UPI", reference: "T123" } }).success).toBe(true);
    expect(saveSaleReturnSchema.safeParse({ ...base, refundNow: { mode: "CHEQUE" } }).success).toBe(false);
  });
});

describe("saleReturnFilterSchema", () => {
  it("drops unusable values instead of failing", () => {
    expect(saleReturnFilterSchema.parse({ q: "  ", from: "bad", to: "2026-12-01", page: "abc" })).toEqual({ q: undefined, from: undefined, to: "2026-12-01", page: 1 });
    expect(saleReturnFilterSchema.parse({ q: " CN-1 ", page: "3" })).toMatchObject({ q: "CN-1", page: 3 });
    expect(saleReturnFilterSchema.parse({}).page).toBe(1);
  });
});

describe("paths", () => {
  it("uses the /pharmacy prefix", () => {
    expect(paths.sales).toBe("/pharmacy/sales");
    expect(paths.returnPrint(9)).toBe("/pharmacy/returns/9/print");
  });
});
