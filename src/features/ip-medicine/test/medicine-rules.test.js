import { describe, expect, it } from "vitest";
import { allocateFefo, endDateOf, estimateQuantity, issueCharge, scheduleDoses } from "../rules/medicine-rules.js";
import { administerSchema, issueSchema, orderSchema, returnSchema } from "../validations/medicine-validation.js";

const at = (iso) => new Date(`${iso}+05:30`);

describe("scheduleDoses", () => {
  it("makes the doses of every day of the course at the usual times", () => {
    const doses = scheduleDoses({ startDate: "2026-12-05", durationDays: 2, timesPerDay: 2 }, at("2026-12-05T06:00"));
    expect(doses.map((d) => d.scheduledAt.toISOString())).toEqual([at("2026-12-05T08:00"), at("2026-12-05T20:00"), at("2026-12-06T08:00"), at("2026-12-06T20:00")].map((d) => d.toISOString()));
  });
  it("leaves out the doses of the first day that are already past", () => {
    const doses = scheduleDoses({ startDate: "2026-12-05", durationDays: 1, timesPerDay: 3 }, at("2026-12-05T13:00"));
    expect(doses).toHaveLength(2);
  });
  it("has none for an as-needed order, and refuses more than 6 a day", () => {
    expect(scheduleDoses({ startDate: "2026-12-05", durationDays: 5, timesPerDay: null })).toEqual([]);
    expect(() => scheduleDoses({ startDate: "2026-12-05", durationDays: 1, timesPerDay: 7 })).toThrow();
  });
});

describe("quantities and charges", () => {
  it("works out the end date and the units for the course", () => {
    expect(endDateOf("2026-12-05", 5)).toBe("2026-12-09");
    expect(estimateQuantity({ timesPerDay: 3, durationDays: 5, unitsPerDose: 2 })).toBe(30);
    expect(estimateQuantity({ timesPerDay: 2, durationDays: 3, unitsPerDose: 0.5 })).toBe(3);
    expect(estimateQuantity({ timesPerDay: null, durationDays: 5, unitsPerDose: 1 })).toBeNull();
  });
  it("takes batches earliest expiry first and reports what is short", () => {
    const batches = [{ id: 2, expiryDate: "2027-06-01", qtyOnHand: 10 }, { id: 1, expiryDate: "2027-01-01", qtyOnHand: 4 }, { id: 3, expiryDate: null, qtyOnHand: 50 }];
    expect(allocateFefo(batches, 12)).toEqual({ allocations: [{ batchId: 1, quantity: 4 }, { batchId: 2, quantity: 8 }], shortage: 0 });
    expect(allocateFefo([{ id: 1, expiryDate: null, qtyOnHand: 3 }], 5)).toEqual({ allocations: [{ batchId: 1, quantity: 3 }], shortage: 2 });
  });
  it("charges what was kept: (issued - returned) x rate, in paise", () => {
    expect(issueCharge({ quantity: 10, returnedQty: 4, rate: "2.50" })).toBe(1500);
  });
});

describe("validation", () => {
  const order = { admissionId: "70", itemId: "4", dose: "500 mg", route: "ORAL", frequency: "1-0-1", timesPerDay: "2", unitsPerDose: "1", durationDays: "5", startDate: "2026-12-05", timing: "AFTER", instructions: "" };
  it("reads an order, with as-needed as a blank number of doses", () => {
    expect(orderSchema.parse(order)).toMatchObject({ admissionId: 70, itemId: 4, timesPerDay: 2, durationDays: 5, unitsPerDose: 1, instructions: null });
    expect(orderSchema.parse({ ...order, timesPerDay: "" }).timesPerDay).toBeNull();
    expect(orderSchema.parse({ ...order, unitsPerDose: "0,5" }).unitsPerDose).toBe(0.5);
  });
  it("refuses a bad route, too many doses or days, and an empty dose", () => {
    expect(orderSchema.safeParse({ ...order, route: "NASAL" }).success).toBe(false);
    expect(orderSchema.safeParse({ ...order, timesPerDay: "7" }).success).toBe(false);
    expect(orderSchema.safeParse({ ...order, durationDays: "40" }).success).toBe(false);
    expect(orderSchema.safeParse({ ...order, dose: " " }).success).toBe(false);
  });
  it("a dose not given needs the reason; a given one does not", () => {
    expect(administerSchema.safeParse({ status: "GIVEN", givenDose: "500 mg", remarks: "", actualDate: "", actualTime: "" }).success).toBe(true);
    expect(administerSchema.safeParse({ status: "REFUSED", remarks: "", actualDate: "", actualTime: "" }).success).toBe(false);
    expect(administerSchema.safeParse({ status: "HELD", remarks: "Vomiting", actualDate: "2026-12-05", actualTime: "" }).success).toBe(false);
  });
  it("an issue is for an order, or an emergency issue of a medicine with its reason", () => {
    expect(issueSchema.safeParse({ admissionId: "70", orderId: "9", quantity: "10" }).success).toBe(true);
    expect(issueSchema.safeParse({ admissionId: "70", quantity: "10" }).success).toBe(false);
    expect(issueSchema.safeParse({ admissionId: "70", itemId: "4", quantity: "10", remarks: "" }).success).toBe(false);
    expect(issueSchema.safeParse({ admissionId: "70", itemId: "4", quantity: "10", remarks: "Seizure" }).success).toBe(true);
    expect(returnSchema.safeParse({ quantity: "2", reason: "ab" }).success).toBe(false);
  });
});
