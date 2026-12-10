import { describe, expect, it } from "vitest";
import { createRoomTypeSchema, updateRoomTypeSchema } from "../validations/ip-room-type-validation.js";

const base = (extra = {}) => ({ code: " acdlx ", name: "A/C Deluxe", shortName: "ACDLX", effectiveFrom: "2026-12-10", rates: [{ categoryId: "79", dayRate: "3000", hourlyRate: "125" }], ...extra });

describe("room type validation", () => {
  it("upper-cases the code, reads ids and money from text and keeps money as 2-decimal text", () => {
    const data = createRoomTypeSchema.parse(base());
    expect(data.code).toBe("ACDLX");
    expect(data.isIcu).toBe(false);
    expect(data.rates).toEqual([{ categoryId: 79, dayRate: "3000.00", hourlyRate: "125.00" }]);
  });

  it("treats a blank hourly rate as 0.00 and refuses a negative or non-numeric amount", () => {
    expect(createRoomTypeSchema.parse(base({ rates: [{ categoryId: 79, dayRate: "700", hourlyRate: "" }] })).rates[0].hourlyRate).toBe("0.00");
    expect(createRoomTypeSchema.safeParse(base({ rates: [{ categoryId: 79, dayRate: "-1", hourlyRate: "0" }] })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ rates: [{ categoryId: 79, dayRate: "abc", hourlyRate: "0" }] })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ rates: [{ categoryId: 79, dayRate: "1.234", hourlyRate: "0" }] })).success).toBe(false);
  });

  it("needs at least one head, each head once, and a head that is chosen", () => {
    expect(createRoomTypeSchema.safeParse(base({ rates: [] })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ rates: [{ categoryId: 79, dayRate: "1", hourlyRate: "0" }, { categoryId: "79", dayRate: "2", hourlyRate: "0" }] })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ rates: [{ categoryId: "", dayRate: "1", hourlyRate: "0" }] })).success).toBe(false);
  });

  it("needs the name, the short name and a date", () => {
    expect(createRoomTypeSchema.safeParse(base({ name: "  " })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ shortName: "" })).success).toBe(false);
    expect(createRoomTypeSchema.safeParse(base({ effectiveFrom: "10/12/2026" })).success).toBe(false);
  });

  it("an update has no code and carries the active flag", () => {
    const data = updateRoomTypeSchema.parse(base({ isActive: false }));
    expect(data.code).toBeUndefined();
    expect(data.isActive).toBe(false);
  });
});
