import { describe, expect, it } from "vitest";
import { allocateSchema, bedStatusSchema, createBedSchema, transferSchema, updateBedSchema } from "../validations/ip-bed-validation.js";

describe("bed validation", () => {
  it("reads a bed: trims and upper-cases the number, knows the category", () => {
    expect(createBedSchema.parse({ roomId: "3", bedNo: " b1 ", category: "ICU" })).toEqual({ roomId: 3, bedNo: "B1", category: "ICU" });
    expect(createBedSchema.safeParse({ roomId: "3", bedNo: "", category: "ICU" }).success).toBe(false);
    expect(createBedSchema.safeParse({ roomId: "3", bedNo: "B1", category: "PENTHOUSE" }).success).toBe(false);
    expect(updateBedSchema.parse({ category: "GENERAL", isActive: false })).toEqual({ category: "GENERAL", isActive: false });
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
