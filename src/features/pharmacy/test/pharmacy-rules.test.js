import { describe, expect, it } from "vitest";
import { computeBill } from "../../billing/rules/bill-rules.js";
import { allocateFefo, computeSaleTax, remainingToDispense } from "../rules/pharmacy-rules.js";
import { createSaleSchema, searchCollectionsSchema } from "../validations/pharmacy-validation.js";

describe("allocateFefo (earliest expiry first)", () => {
  const batches = [
    { id: 3, expiryDate: "2027-06-01", qtyOnHand: 50 },
    { id: 1, expiryDate: "2027-01-15", qtyOnHand: 20 },
    { id: 2, expiryDate: null, qtyOnHand: 100 },
    { id: 4, expiryDate: "2027-01-15", qtyOnHand: 5 },
    { id: 5, expiryDate: "2026-12-01", qtyOnHand: 0 },
  ];

  it("takes from the earliest expiry first, a tie by batch id, and a batch with no expiry last", () => {
    expect(allocateFefo(batches, 30)).toEqual({ allocations: [{ batchId: 1, quantity: 20 }, { batchId: 4, quantity: 5 }, { batchId: 3, quantity: 5 }], shortage: 0 });
    expect(allocateFefo(batches, 100).allocations.map((a) => a.batchId)).toEqual([1, 4, 3, 2]);
  });

  it("skips an empty batch and reports what could not be found", () => {
    const r = allocateFefo(batches, 500);
    expect(r.allocations.reduce((t, a) => t + a.quantity, 0)).toBe(175);
    expect(r.shortage).toBe(325);
    expect(r.allocations.some((a) => a.batchId === 5)).toBe(false);
  });

  it("takes exactly what is asked from one batch", () => {
    expect(allocateFefo(batches, 7)).toEqual({ allocations: [{ batchId: 1, quantity: 7 }], shortage: 0 });
  });

  it("does not change the list it is given", () => {
    const copy = JSON.stringify(batches);
    allocateFefo(batches, 10);
    expect(JSON.stringify(batches)).toBe(copy);
  });
});

describe("remainingToDispense", () => {
  it("is what was prescribed less what was dispensed, never below 0, and unknown when no quantity was prescribed", () => {
    expect(remainingToDispense(10, 4)).toBe(6);
    expect(remainingToDispense(10, 12)).toBe(0);
    expect(remainingToDispense(null, 3)).toBeNull();
  });
});

describe("createSaleSchema", () => {
  const line = { batchId: "9", quantity: "3" };
  const who = { customerName: "Asha", customerMobile: "9876543210" };

  it("accepts a counter sale with a customer name and mobile number (age and sex are optional)", () => {
    const d = createSaleSchema.parse({ ...who, lines: [line] });
    expect(d).toMatchObject({ patientId: null, consultationId: null, customerName: "Asha", customerMobile: "9876543210", customerAge: null, customerSex: null, payments: [] });
    expect(d.lines[0]).toMatchObject({ batchId: 9, quantity: 3, discount: null, prescriptionId: null });
  });

  it("keeps the customer's age and sex when given", () => {
    expect(createSaleSchema.parse({ ...who, customerAge: "34", customerSex: "FEMALE", lines: [line] })).toMatchObject({ customerAge: 34, customerSex: "FEMALE" });
    expect(createSaleSchema.parse({ ...who, customerAge: "", customerSex: null, lines: [line] })).toMatchObject({ customerAge: null, customerSex: null });
  });

  it("refuses a counter sale without the customer's name or mobile number, and a bad age or sex", () => {
    expect(createSaleSchema.safeParse({ lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ customerName: "Asha", lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ customerMobile: "9876543210", lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...who, customerMobile: "12345", lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...who, customerAge: "200", lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...who, customerSex: "X", lines: [line] }).success).toBe(false);
  });

  it("does not take a rate from the screen: the price comes from the batch", () => {
    const d = createSaleSchema.parse({ ...who, lines: [{ ...line, rate: "0.01" }] });
    expect(d.lines[0]).not.toHaveProperty("rate");
  });

  it("drops the typed customer when a patient is chosen", () => {
    expect(createSaleSchema.parse({ patientId: "4", customerName: "Someone", customerMobile: "9876543210", customerAge: "30", customerSex: "MALE", lines: [line] })).toMatchObject({ patientId: 4, customerName: null, customerMobile: null, customerAge: null, customerSex: null });
  });

  it("refuses a prescription sale without a patient, a prescription line outside a prescription sale, an empty sale and the same batch twice", () => {
    expect(createSaleSchema.safeParse({ consultationId: "2", lines: [line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ lines: [{ ...line, prescriptionId: "5" }] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ lines: [] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ lines: [line, line] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ lines: [{ ...line, quantity: "0" }] }).success).toBe(false);
  });

  it("needs a reason for a discount on a line and on the whole sale", () => {
    expect(createSaleSchema.safeParse({ lines: [{ ...line, discount: { type: "PERCENT", value: "10" } }] }).success).toBe(false);
    expect(createSaleSchema.safeParse({ lines: [line], discount: { type: "AMOUNT", value: "5" } }).success).toBe(false);
    expect(createSaleSchema.safeParse({ ...who, lines: [{ ...line, discount: { type: "PERCENT", value: "10" }, discountReason: "Staff" }], discount: { type: "AMOUNT", value: "5" }, discountReason: "Offer" }).success).toBe(true);
  });
});

describe("computeSaleTax (GST added on top, split into CGST and SGST)", () => {
  const sale = (lines, discount = null) => computeBill(lines, discount);

  it("adds the batch's GST to the discounted amount and splits it in two halves", () => {
    const worked = sale([{ rate: "100", quantity: 10 }]); // 1000.00
    const tax = computeSaleTax(worked, ["12.00"]);
    expect(tax.lines[0]).toEqual({ taxable: "1000.00", cgst: "60.00", sgst: "60.00" });
    expect(tax).toMatchObject({ cgstTotal: "60.00", sgstTotal: "60.00", taxTotal: "120.00", payable: "1120.00" });
  });

  it("takes the line discount off before the tax, and each line keeps its own rate", () => {
    const worked = sale([{ rate: "100", quantity: 10, discount: { type: "PERCENT", value: "10" } }, { rate: "50", quantity: 2 }]); // 900 + 100
    const tax = computeSaleTax(worked, ["5.00", "0.00"]);
    expect(tax.lines.map((l) => l.taxable)).toEqual(["900.00", "100.00"]);
    expect(tax).toMatchObject({ cgstTotal: "22.50", sgstTotal: "22.50", payable: "1045.00" });
  });

  it("shares the bill discount over the lines so the tax is on what is really paid for", () => {
    const worked = sale([{ rate: "100", quantity: 1 }, { rate: "300", quantity: 1 }], { type: "AMOUNT", value: "40" }); // 400 - 40
    const tax = computeSaleTax(worked, ["18.00", "18.00"]);
    expect(tax.lines.map((l) => l.taxable)).toEqual(["90.00", "270.00"]);
    expect(tax.payable).toBe("424.80"); // 360 + 18% = 64.80
  });

  it("keeps CGST + SGST equal to the GST of an odd number of paise, and gives no tax at 0%", () => {
    const worked = sale([{ rate: "0.05", quantity: 1 }]);
    const t = computeSaleTax(worked, ["18.00"]); // 0.9 paise rounds to 1: one paisa goes to SGST
    expect(Number(t.cgstTotal) + Number(t.sgstTotal)).toBeCloseTo(0.01);
    expect(computeSaleTax(sale([{ rate: "100", quantity: 1 }]), ["0.00"])).toMatchObject({ taxTotal: "0.00", payable: "100.00" });
  });
});

describe("searchCollectionsSchema", () => {
  const range = { from: "2026-12-01", to: "2026-12-14" };

  it("defaults to everything, page 1, no search text", () => {
    expect(searchCollectionsSchema.parse(range)).toEqual({ ...range, q: "", kind: "ALL", page: 1 });
  });

  it("takes a kind of ALL, COLLECT or PAYOUT and refuses anything else", () => {
    expect(searchCollectionsSchema.parse({ ...range, kind: "PAYOUT", page: "2" })).toMatchObject({ kind: "PAYOUT", page: 2 });
    expect(searchCollectionsSchema.safeParse({ ...range, kind: "REFUND" }).success).toBe(false);
  });

  it("refuses a range that ends before it starts, or is longer than 92 days", () => {
    expect(searchCollectionsSchema.safeParse({ from: "2026-12-14", to: "2026-12-01" }).success).toBe(false);
    expect(searchCollectionsSchema.safeParse({ from: "2026-01-01", to: "2026-12-14" }).success).toBe(false);
  });
});
