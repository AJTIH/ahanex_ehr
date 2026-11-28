import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/features/hr-master/import/csv";

describe("csv", () => {
  it("round-trips commas, quotes, line breaks and Malayalam", () => {
    const rows = [
      { a: "plain", b: 'has "quotes"', c: "കൊല്ലം" },
      { a: "one, two", b: "line\nbreak", c: "" },
    ];
    expect(parseCsv(toCsv(rows, ["a", "b", "c"]))).toEqual(rows);
  });

  it("writes a BOM and CRLF, and the reader accepts both with or without them", () => {
    const text = toCsv([{ a: "1" }], ["a"]);
    expect(text.startsWith("﻿")).toBe(true);
    expect(text).toContain("\r\n");
    expect(parseCsv("a,b\n1,2\n")).toEqual([{ a: "1", b: "2" }]);
  });

  it("reads a file a spreadsheet saved tab-separated, including quoted cells with commas", () => {
    expect(parseCsv('a\tb\tc\r\n1\t"x, y"\tകൊല്ലം\r\n')).toEqual([{ a: "1", b: "x, y", c: "കൊല്ലം" }]);
    expect(parseCsv("a,b\n1,2\n")).toEqual([{ a: "1", b: "2" }]);
    expect(parseCsv("a,b\n1,x\ty\n")).toEqual([{ a: "1", b: "x\ty" }]); // a comma file with a tab inside a cell is still a comma file
  });

  it("ignores blank lines and fills missing cells with an empty string", () => {
    expect(parseCsv("a,b\n\n1\n")).toEqual([{ a: "1", b: "" }]);
    expect(parseCsv("")).toEqual([]);
  });
});
