import { describe, expect, it } from "vitest";
import { allocateSchema, bedStatusSchema, createBedSchema, transferSchema, updateBedSchema } from "../validations/ip-bed-validation.js";

describe("bed validation", () => {
  it("reads a bed: trims and upper-cases the number, needs a room type", () => {
    expect(createBedSchema.parse({ roomId: "3", bedNo: " b1 ", roomTypeId: "5" })).toEqual({ roomId: 3, bedNo: "B1", roomTypeId: 5 });
    expect(createBedSchema.safeParse({ roomId: "3", bedNo: "", roomTypeId: 5 }).success).toBe(false);
    expect(createBedSchema.safeParse({ roomId: "3", bedNo: "B1" }).success).toBe(false);
    expect(createBedSchema.safeParse({ roomId: "3", bedNo: "B1", roomTypeId: "abc" }).success).toBe(false);
    expect(updateBedSchema.parse({ roomTypeId: 1, isActive: false })).toEqual({ roomTypeId: 1, isActive: false });
  });

  it("does not allow Occupied to be set by hand", () => {
    expect(bedStatusSchema.safeParse({ status: "OCCUPIED" }).success).toBe(false);
    expect(bedStatusSchema.parse({ status: "CLEANING", note: " after discharge " }).note).toBe("after discharge");
  });

  it("allocation and transfer need the ids, and a transfer a reason", () => {
    expect(allocateSchema.safeParse({ admissionId: "", bedId: "1" }).success).toBe(false);
    expect(allocateSchema.parse({ admissionId: "70", bedId: "12" })).toEqual({ admissionId: 70, bedId: 12 });
    expect(transferSchema.safeParse({ admissionId: 70, bedId: 12, reason: "ab" }).success).toBe(false);
    expect(transferSchema.parse({ admissionId: 70, bedId: 12, reason: "Needs ICU" }).reason).toBe("Needs ICU");
  });
});
