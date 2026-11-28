import { describe, expect, it } from "vitest";
import { saveShiftDepartmentsSchema, shiftSchema, updateShiftSchema } from "@/features/shift/validations/shift-validation";

const base = {
  code: "m", name: "Morning", kind: "WORK", startTime: "07:00", endTime: "15:00", crossesMidnight: false,
  breakStart: "", breakEnd: "", inWindowStart: "", inWindowEnd: "", outWindowStart: "", outWindowEnd: "", isNightShift: false,
};
const bad = (patch, schema = shiftSchema) => schema.safeParse({ ...base, ...patch });
const message = (result) => result.error.issues.map((i) => i.message).join(" | ");

describe("shiftSchema", () => {
  it("upper-cases the code, trims the name and turns empty times into null", () => {
    expect(shiftSchema.parse({ ...base, name: "  Morning   shift " })).toMatchObject({ code: "M", name: "Morning shift", breakStart: null, inWindowStart: null, startTime: "07:00", endTime: "15:00" });
  });

  it("refuses a code over 20 characters, an empty code and a symbol; a name over 100", () => {
    expect(bad({ code: "A".repeat(21) }).success).toBe(false);
    expect(bad({ code: "A".repeat(20) }).success).toBe(true);
    expect(bad({ code: "" }).success).toBe(false);
    expect(bad({ code: "M-1" }).success).toBe(false);
    expect(bad({ name: "x".repeat(101) }).success).toBe(false);
    expect(bad({ name: " " }).success).toBe(false);
  });

  it("refuses a kind outside the list", () => {
    expect(bad({ kind: "HOLIDAY" }).success).toBe(false);
  });

  it("refuses a WORK shift without a start time or an end time", () => {
    expect(message(bad({ startTime: "" }))).toContain("Enter the start time.");
    expect(message(bad({ endTime: "" }))).toContain("Enter the end time.");
    expect(message(bad({ startTime: null, endTime: null }))).toContain("start time");
  });

  it("refuses an end before the start unless the shift crosses midnight", () => {
    expect(message(bad({ startTime: "19:00", endTime: "07:00" }))).toContain("must be after the start time");
    expect(bad({ startTime: "19:00", endTime: "07:00", crossesMidnight: true }).success).toBe(true);
  });

  it("refuses 'Ends after midnight' when the end is later than the start the same day", () => {
    const result = bad({ startTime: "07:00", endTime: "15:00", crossesMidnight: true });
    expect(result.success).toBe(false);
    expect(result.error.issues).toEqual([expect.objectContaining({ path: ["endTime"], message: "Untick \"Ends after midnight\" — this shift ends the same day." })]);
    expect(bad({ startTime: "23:00", endTime: "06:00", crossesMidnight: true }).success).toBe(true);
    expect(bad({ startTime: "07:00", endTime: "15:00", crossesMidnight: false }).success).toBe(true);
  });

  it("refuses an end equal to the start, with or without crossing midnight", () => {
    expect(message(bad({ endTime: "07:00" }))).toContain("cannot be the same");
    expect(message(bad({ endTime: "07:00", crossesMidnight: true }))).toContain("cannot be the same");
  });

  it("refuses bad time text", () => {
    for (const startTime of ["7:00", "24:00", "07:60", "seven", "07:00:00"]) expect(bad({ startTime }).success).toBe(false);
    expect(message(bad({ startTime: "25:00" }))).toContain("24-hour");
  });

  it("accepts a break inside the shift and refuses one outside it, or with one time only", () => {
    expect(bad({ breakStart: "11:00", breakEnd: "11:30" }).success).toBe(true);
    expect(message(bad({ breakStart: "06:00", breakEnd: "06:30" }))).toContain("inside the shift");
    expect(message(bad({ breakStart: "14:30", breakEnd: "15:30" }))).toContain("inside the shift");
    expect(message(bad({ breakStart: "12:00", breakEnd: "11:00" }))).toContain("inside the shift");
    expect(message(bad({ breakStart: "11:00" }))).toContain("both break times");
  });

  it("checks the break of a night shift across midnight", () => {
    const night = { startTime: "19:00", endTime: "07:00", crossesMidnight: true };
    expect(bad({ ...night, breakStart: "23:30", breakEnd: "00:30" }).success).toBe(true);
    expect(bad({ ...night, breakStart: "02:00", breakEnd: "02:30" }).success).toBe(true);
    expect(bad({ ...night, breakStart: "10:00", breakEnd: "10:30" }).success).toBe(false);
  });

  it("accepts ordered punch windows and refuses reversed or half-filled ones", () => {
    expect(bad({ inWindowStart: "05:00", inWindowEnd: "08:30", outWindowStart: "14:30", outWindowEnd: "18:00" }).success).toBe(true);
    expect(message(bad({ inWindowStart: "08:30", inWindowEnd: "05:00" }))).toContain("start before it ends");
    expect(message(bad({ outWindowStart: "15:00", outWindowEnd: "15:00" }))).toContain("start before it ends");
    expect(message(bad({ inWindowStart: "05:00" }))).toContain("both times");
  });

  it("drops the times and flags of an off kind", () => {
    expect(shiftSchema.parse({ ...base, kind: "WEEKLY_OFF", startTime: "09:99", breakStart: "11:00", crossesMidnight: true, isNightShift: true })).toMatchObject({
      kind: "WEEKLY_OFF", startTime: null, endTime: null, crossesMidnight: false, breakStart: null, isNightShift: false,
    });
    expect(shiftSchema.safeParse({ ...base, kind: "OTHER_OFF", startTime: "", endTime: "" }).success).toBe(true);
  });
});

describe("updateShiftSchema", () => {
  const { code: _code, ...edit } = base;
  it("needs isActive and has no code", () => {
    expect(updateShiftSchema.safeParse(edit).success).toBe(false);
    expect(updateShiftSchema.parse({ ...edit, isActive: true })).not.toHaveProperty("code");
  });
});

describe("saveShiftDepartmentsSchema", () => {
  const token = "2026-11-22T10:00:00.000Z";
  it("accepts up to 300 distinct ids", () => {
    expect(saveShiftDepartmentsSchema.safeParse({ departmentIds: Array.from({ length: 300 }, (_, i) => i + 1), expectedUpdatedAt: token }).success).toBe(true);
    expect(saveShiftDepartmentsSchema.safeParse({ departmentIds: Array.from({ length: 301 }, (_, i) => i + 1), expectedUpdatedAt: token }).success).toBe(false);
  });
  it("refuses duplicates, non-positive ids and a missing token", () => {
    expect(saveShiftDepartmentsSchema.safeParse({ departmentIds: [1, 1], expectedUpdatedAt: token }).success).toBe(false);
    expect(saveShiftDepartmentsSchema.safeParse({ departmentIds: [0], expectedUpdatedAt: token }).success).toBe(false);
    expect(saveShiftDepartmentsSchema.safeParse({ departmentIds: [1], expectedUpdatedAt: "" }).success).toBe(false);
  });
});
