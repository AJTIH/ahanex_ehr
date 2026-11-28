import { describe, expect, it } from "vitest";
import { rowsThatFit } from "@/components/common/fit-page-size";
import { parsePageSize } from "@/lib/pagination";

describe("rowsThatFit", () => {
  const base = { tableTop: 200, headHeight: 90, rowHeight: 41 };

  it("fills the height left under the table, whole rows only", () => {
    // 900 - 200 - 90 - 72 = 538 -> 13 rows of 41px
    expect(rowsThatFit({ ...base, viewportHeight: 900 })).toBe(13);
  });

  it("a short window still shows 5 rows; a very tall one stops at 100", () => {
    expect(rowsThatFit({ ...base, viewportHeight: 300 })).toBe(5);
    expect(rowsThatFit({ ...base, viewportHeight: 20000 })).toBe(100);
  });

  it("uses a default row height while the table has no rows to measure", () => {
    expect(rowsThatFit({ ...base, rowHeight: 0, viewportHeight: 900 })).toBe(13);
  });
});

describe("parsePageSize", () => {
  it("clamps to 5..100 and falls back to 50 for anything that is not a number", () => {
    expect(parsePageSize("14")).toBe(14);
    expect(parsePageSize("2")).toBe(5);
    expect(parsePageSize("500")).toBe(100);
    expect(parsePageSize("abc")).toBe(50);
    expect(parsePageSize(undefined)).toBe(50);
  });
});
