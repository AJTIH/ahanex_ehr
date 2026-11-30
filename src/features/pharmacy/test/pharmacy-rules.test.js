import { describe, expect, it } from "vitest";
import { allocateFefo, remainingToDispense } from "../rules/pharmacy-rules.js";
import { createSaleSchema } from "../validations/pharmacy-validation.js";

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

  it("accepts a counter sale with no customer at all", () => {
    const d = createSaleSchema.parse({ lines: [line] });
    expect(d).toMatchObject({ patientId: null, consultationId: null, customerName: null, payments: [] });
    expect(d.lines[0]).toMatchObject({ batchId: 9, quantity: 3, discount: null, prescriptionId: null });
  });

  it("does not take a rate from the screen: the price comes from the batch", () => {
    const d = createSaleSchema.parse({ lines: [{ ...line, rate: "0.01" }] });
    expect(d.lines[0]).not.toHaveProperty("rate");
  });

  it("drops the typed customer when a patient is chosen", () => {
    expect(createSaleSchema.parse({ patientId: "4", customerName: "Someone", lines: [line] })).toMatchObject({ patientId: 4, customerName: null });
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
    expect(createSaleSchema.safeParse({ lines: [{ ...line, discount: { type: "PERCENT", value: "10" }, discountReason: "Staff" }], discount: { type: "AMOUNT", value: "5" }, discountReason: "Offer" }).success).toBe(true);
  });
});
