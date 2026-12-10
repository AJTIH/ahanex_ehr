import { describe, expect, it } from "vitest";
import { batchTotals, rowLine, rowTime } from "../rules/service-batch-rules.js";

describe("rowLine", () => {
  it("works in paise: rate x units, then a percent off", () => {
    expect(rowLine({ rate: "500.00", quantity: 2 })).toEqual({ amount: "1000.00", discountAmount: "0.00", netAmount: "1000.00" });
    expect(rowLine({ rate: "33.33", quantity: 3 })).toMatchObject({ amount: "99.99" });
    expect(rowLine({ rate: "250.00", quantity: 1, discountPercent: "10" })).toEqual({ amount: "250.00", discountAmount: "25.00", netAmount: "225.00" });
    expect(rowLine({ rate: "99.99", quantity: 1, discountPercent: "12.5" })).toEqual({ amount: "99.99", discountAmount: "12.50", netAmount: "87.49" });
  });
  it("a 100 percent discount leaves nothing to pay", () => {
    expect(rowLine({ rate: "300.00", quantity: 2, discountPercent: "100" }).netAmount).toBe("0.00");
  });
});

describe("batchTotals", () => {
  it("adds gross, discount and net without float drift", () => {
    expect(batchTotals([{ amount: "0.10", discountAmount: "0.00", netAmount: "0.10" }, { amount: "0.20", discountAmount: "0.05", netAmount: "0.15" }])).toEqual({ gross: "0.30", discount: "0.05", net: "0.25" });
    expect(batchTotals([])).toEqual({ gross: "0.00", discount: "0.00", net: "0.00" });
  });
});

describe("rowTime", () => {
  const now = new Date("2026-12-06T10:00:00.000Z"); // 15:30 on the clinic's clock
  const admittedAt = "2026-12-05T04:30:00.000Z"; // 10:00 on 5 Dec, clinic time
  it("is now when nothing is given", () => {
    expect(rowTime({ now, admittedAt }).at).toEqual(now);
  });
  it("takes the entry's date and time, and a row's own date and time over it", () => {
    expect(rowTime({ now, admittedAt, entryDate: "2026-12-06", entryTime: "09:00" }).at.toISOString()).toBe("2026-12-06T03:30:00.000Z");
    expect(rowTime({ now, admittedAt, entryDate: "2026-12-06", entryTime: "09:00", performedDate: "2026-12-05", performedTime: "18:00" }).at.toISOString()).toBe("2026-12-05T12:30:00.000Z");
  });
  it("refuses a time in the future, with five minutes' grace, and one before the admission (review focus 5)", () => {
    expect(rowTime({ now, admittedAt, performedDate: "2026-12-06", performedTime: "15:34" }).at).toBeTruthy(); // 4 minutes ahead
    expect(rowTime({ now, admittedAt, performedDate: "2026-12-06", performedTime: "15:40" })).toEqual({ error: "The time cannot be in the future." });
    expect(rowTime({ now, admittedAt, performedDate: "2026-12-05", performedTime: "09:59" })).toEqual({ error: "The time cannot be before the admission." });
    expect(rowTime({ now, admittedAt, performedDate: "2026-12-05", performedTime: "10:00" }).at).toBeTruthy();
  });
  it("refuses a date that is not real", () => {
    expect(rowTime({ now, admittedAt, performedDate: "2026-02-30", performedTime: "10:00" })).toEqual({ error: "Enter a valid date and time." });
  });
});
