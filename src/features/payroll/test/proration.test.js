import { describe, expect, it } from "vitest";
import { prorate, sumCents } from "@/features/payroll/rules/proration";

describe("payroll proration", () => {
  it("prorates by paid days, rounding half up to the whole rupee", () => {
    expect(prorate("30000.00", 28, 30)).toBe("28000.00");
    expect(prorate("10000.00", 10, 30)).toBe("3333.00");
    expect(prorate("100.00", 0, 30)).toBe("0.00");
    expect(prorate("100.00", 1, 2)).toBe("50.00");
    expect(prorate("1.00", 1, 2)).toBe("1.00");
  });

  it("accepts half days and refuses bad day counts", () => {
    expect(prorate("30000.00", 27.5, 30)).toBe("27500.00");
    expect(prorate("30000.00", 30, 30)).toBe("30000.00");
    expect(() => prorate("100.00", 0.3, 30)).toThrow();
    expect(() => prorate("100.00", 31, 30)).toThrow();
    expect(() => prorate("100.00", -1, 30)).toThrow();
    expect(() => prorate("100.00", 400, 400)).toThrow();
    expect(() => prorate("100.00", 0, 0)).toThrow();
  });

  it("sums in cents", () => {
    expect(sumCents(["0.10", "0.20"])).toBe("0.30");
    expect(sumCents([])).toBe("0.00");
  });
});
