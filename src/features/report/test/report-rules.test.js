import { describe, expect, it } from "vitest";
import { ageInDays, csvCell, fromPaiseSigned, pivotCollection, resolveRange, sumColumns, toCsv } from "../rules/report-rules.js";

describe("resolveRange", () => {
  const today = "2026-11-29";

  it("defaults to the first of the month up to today, or to the given default start", () => {
    expect(resolveRange({}, today)).toEqual({ from: "2026-11-01", to: today });
    expect(resolveRange({}, today, { defaultFrom: "2026-08-31" })).toEqual({ from: "2026-08-31", to: today });
  });

  it("uses the dates given, and falls back for junk instead of failing", () => {
    expect(resolveRange({ from: "2026-10-01", to: "2026-10-31" }, today)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(resolveRange({ from: "nonsense", to: "2026-13-45" }, today)).toEqual({ from: "2026-11-01", to: today });
    expect(resolveRange({ from: "2026-02-30" }, today)).toEqual({ from: "2026-11-01", to: today }); // a day that does not exist
  });

  it("refuses a range that ends before it starts or is longer than a year", () => {
    expect(resolveRange({ from: "2026-11-10", to: "2026-11-01" }, today).error).toMatch(/after the end/);
    expect(resolveRange({ from: "2025-01-01", to: "2026-11-29" }, today).error).toMatch(/at most 366/);
    expect(resolveRange({ from: "2026-01-01", to: "2026-12-31" }, "2026-12-31").error).toBeUndefined(); // 365 days is fine
  });
});

describe("pivotCollection", () => {
  const raw = [
    { day: "2026-11-29", source: "PHARMACY", mode: "CASH", received: "100.00", refunded: "0.00" },
    { day: "2026-11-29", source: "CONSULTATION", mode: "CASH", received: "300.00", refunded: "50.00" },
    { day: "2026-11-29", source: "CONSULTATION", mode: "UPI", received: "200.50", refunded: "0.00" },
    { day: "2026-11-28", source: "PROCEDURE", mode: "CARD", received: "0.00", refunded: "40.00" },
  ];

  it("makes one row per day and source with a column per mode, oldest day first and the sources in a fixed order", () => {
    const rows = pivotCollection(raw);
    expect(rows.map((r) => [r.day, r.source])).toEqual([["2026-11-28", "Procedure billing"], ["2026-11-29", "Consultation"], ["2026-11-29", "Pharmacy"]]);
    expect(rows[1]).toMatchObject({ cash: "250.00", upi: "200.50", card: "0.00", received: "500.50", refunded: "50.00", net: "450.50" });
  });

  it("shows a refund-only day as a negative net, exactly", () => {
    expect(pivotCollection(raw)[0]).toMatchObject({ card: "-40.00", received: "0.00", refunded: "40.00", net: "-40.00" });
  });

  it("adds in paise, never in floating point", () => {
    const rows = pivotCollection([
      { day: "2026-11-29", source: "PHARMACY", mode: "CASH", received: "0.10", refunded: "0.00" },
      { day: "2026-11-29", source: "PHARMACY", mode: "CASH", received: "0.20", refunded: "0.00" },
    ]);
    expect(rows[0].received).toBe("0.30");
  });
});

describe("sums", () => {
  it("adds money columns, including negative ones", () => {
    expect(sumColumns([{ net: "10.00" }, { net: "-40.00" }, { net: "5.50" }], ["net"])).toEqual({ net: "-24.50" });
    expect(fromPaiseSigned(-5)).toBe("-0.05");
    expect(fromPaiseSigned(1234)).toBe("12.34");
  });

  it("counts whole days open, never below zero", () => {
    expect(ageInDays("2026-11-20", "2026-11-29")).toBe(9);
    expect(ageInDays("2026-11-29", "2026-11-29")).toBe(0);
    expect(ageInDays("2026-12-05", "2026-11-29")).toBe(0);
  });
});

describe("CSV", () => {
  it("quotes cells with a comma, a quote or a line break, and doubles the quotes", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(12)).toBe("12");
  });

  it("defuses a cell a spreadsheet would run as a formula, but leaves a negative number alone", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+91 98765")).toBe("'+91 98765");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-40.00")).toBe("-40.00");
    expect(csvCell("-evil")).toBe("'-evil");
  });

  it("writes a header, the rows and a totals row, with a BOM and CRLF line ends", () => {
    const columns = [{ key: "name", label: "Doctor" }, { key: "fees", label: "Fees" }];
    const csv = toCsv(columns, [{ name: "Dr. A, Kumar", fees: "300.00" }], { fees: "300.00" });
    expect(csv).toBe('﻿Doctor,Fees\r\n"Dr. A, Kumar",300.00\r\nTotal,300.00\r\n');
    expect(toCsv(columns, [], null)).toBe("﻿Doctor,Fees\r\n");
  });
});
