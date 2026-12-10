import { describe, expect, it } from "vitest";
import { shiftSchema } from "../validations/room-shift-validation.js";

const base = { admissionId: "70", bedId: "12", reason: "Needs ICU care" };
const parse = (extra) => shiftSchema.safeParse({ ...base, ...extra });

describe("shiftSchema", () => {
  it("accepts a shift now (no date, no time)", () => {
    expect(parse({}).data).toEqual({ admissionId: 70, bedId: 12, reason: "Needs ICU care", shiftedAt: null });
  });

  it("turns the clinic's date and time into the instant", () => {
    expect(parse({ shiftedDate: "2026-12-09", shiftedTime: "14:30" }).data.shiftedAt.toISOString()).toBe("2026-12-09T09:00:00.000Z");
  });

  it("needs the date and the time together, and a real date", () => {
    expect(parse({ shiftedDate: "2026-12-09" }).success).toBe(false);
    expect(parse({ shiftedTime: "14:30" }).success).toBe(false);
    expect(parse({ shiftedDate: "2026-13-45", shiftedTime: "14:30" }).success).toBe(false);
  });

  it("needs a bed and a reason", () => {
    expect(parse({ bedId: "" }).success).toBe(false);
    expect(parse({ reason: "x" }).success).toBe(false);
  });
});
