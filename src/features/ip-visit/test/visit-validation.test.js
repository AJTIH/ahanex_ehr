import { describe, expect, it } from "vitest";
import { visitSchema } from "../validations/visit-validation.js";

const base = { requestId: "11111111-1111-4111-8111-111111111111", directFee: "REVISIT", procedureId: "", doctorId: "4", rate: "300" };
const parse = (extra) => visitSchema.safeParse({ ...base, ...extra });
const message = (extra) => parse(extra).error?.issues[0].message;

describe("visitSchema", () => {
  it("accepts a direct fee and normalises the amount", () => {
    expect(parse({}).data).toMatchObject({ directFee: "REVISIT", procedureId: null, doctorId: 4, rate: "300.00", discountPercent: null, performedDate: null });
  });

  it("accepts a visit type", () => {
    expect(parse({ directFee: "", procedureId: "9" }).data).toMatchObject({ directFee: null, procedureId: 9 });
  });

  it("needs exactly one of a direct fee and a visit type", () => {
    expect(message({ procedureId: "9" })).toBe("Choose the visit type.");
    expect(message({ directFee: "" })).toBe("Choose the visit type.");
    expect(parse({ directFee: "FOLLOWUP" }).success).toBe(false);
  });

  it("refuses a blank or zero amount and a missing doctor", () => {
    expect(parse({ rate: "" }).success).toBe(false);
    expect(parse({ rate: "0" }).success).toBe(false);
    expect(message({ doctorId: "" })).toBe("Choose the doctor.");
  });

  it("needs a reason for a discount, and treats 0% as none", () => {
    expect(message({ discountPercent: "10" })).toBe("Give the reason for the discount.");
    expect(parse({ discountPercent: "0" }).data.discountPercent).toBeNull();
    expect(parse({ discountPercent: "101", discountReason: "x" }).success).toBe(false);
  });

  it("needs the date and the time together", () => {
    expect(parse({ performedDate: "2026-12-07" }).success).toBe(false);
    expect(parse({ performedDate: "2026-12-07", performedTime: "10:30" }).success).toBe(true);
  });
});
