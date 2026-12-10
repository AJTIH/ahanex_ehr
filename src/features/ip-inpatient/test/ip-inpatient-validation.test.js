import { describe, expect, it } from "vitest";
import { inpatientFilterSchema } from "../validations/ip-inpatient-validation.js";

describe("inpatient filter validation", () => {
  it("keeps 'none' and numeric ids, reading strings from the address bar", () => {
    expect(inpatientFilterSchema.parse({ stationId: "none", doctorId: "7", q: " ravi ", page: "3" })).toEqual({ stationId: "none", doctorId: 7, q: "ravi", page: 3 });
    expect(inpatientFilterSchema.parse({ stationId: "4" }).stationId).toBe(4);
  });

  it("drops a value that is not usable instead of throwing", () => {
    const data = inpatientFilterSchema.parse({ stationId: "abc", doctorId: "-4", q: "   ", page: "0" });
    expect(data.stationId).toBeUndefined();
    expect(data.doctorId).toBeUndefined();
    expect(data.q).toBeUndefined();
    expect(data.page).toBe(1);
  });

  it("an empty address bar means no filters, first page", () => {
    expect(inpatientFilterSchema.parse({})).toEqual({ stationId: undefined, doctorId: undefined, q: undefined, page: 1 });
    expect(inpatientFilterSchema.parse({ stationId: ["1", "2"], doctorId: "", page: "x" })).toMatchObject({ stationId: undefined, doctorId: undefined, page: 1 });
  });
});
