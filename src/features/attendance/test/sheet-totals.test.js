import { describe, expect, it } from "vitest";
import { sheetTotals } from "../rules/sheet-totals";

const day = (statusCode, extra = {}) => ({ statusCode, status: "X", leave: null, ...extra });
const many = (code, n) => Array.from({ length: n }, () => day(code));
const leave = (code, tenths = 10, extra = {}) => day(code, { status: "ON_LEAVE", leave: { code, tenths }, ...extra });

describe("sheetTotals", () => {
  it("matches the sheet: 19 P/LC, 5 WOFF, 2 CL, 4 A in a 30 day month = 26 calc days", () => {
    const rows = [...many("P", 16), ...many("LC", 3), ...many("WOFF", 5), leave("CL"), leave("CL"), ...many("A", 4)];
    expect(sheetTotals(rows, 30)).toEqual({ P: 19, HD: 0, OFF: 5, H: 0, HP: 0, LV: 2, A: 4, ESI: 0, calcDays: 26, days: 30 });
  });

  it("one half day LOP gives 25.5 (18 P + 0.5 + 5 OFF + 2 LV)", () => {
    const t = sheetTotals([...many("P", 18), day("HD"), ...many("WOFF", 5), leave("EL"), leave("EL")], 30);
    expect(t.HD).toBe(1);
    expect(t.calcDays).toBe(25.5);
  });

  it("a half day leave with a punch is 0.5 leave and 0.5 present", () => {
    const t = sheetTotals([leave("HCL", 5, { status: "HALF_LEAVE", leave: { code: "CL", tenths: 5 } })], 30);
    expect(t).toMatchObject({ LV: 0.5, P: 0.5, calcDays: 1 });
  });

  it("a half day leave without a punch is 0.5 leave and nothing else", () => {
    const t = sheetTotals([leave("HDCL", 5, { status: "HALF_LEAVE_NO_PUNCH", leave: { code: "CL", tenths: 5 } })], 30);
    expect(t).toMatchObject({ LV: 0.5, P: 0, HD: 0, calcDays: 0.5 });
  });

  it("not joined, resigned, not rostered, in progress, upcoming and flagged missed punch count nowhere", () => {
    const t = sheetTotals(["NJ", "RD", "NR", "IP", "-", "MP"].map((c) => day(c)), 30);
    expect(t).toEqual({ P: 0, HD: 0, OFF: 0, H: 0, HP: 0, LV: 0, A: 0, ESI: 0, calcDays: 0, days: 30 });
  });

  it("leave without pay is not LV; ESI leave counts in ESI only", () => {
    const t = sheetTotals([leave("LWP"), leave("ESI")], 30);
    expect(t).toMatchObject({ LV: 0, ESI: 1, calcDays: 0 });
  });

  it("counts holiday, holiday present, UA and the off codes", () => {
    const t = sheetTotals([day("H"), day("HP"), day("UA"), day("COFF"), day("NOFF")], 30);
    expect(t).toMatchObject({ H: 1, HP: 1, A: 1, OFF: 2, calcDays: 4 });
  });
});
