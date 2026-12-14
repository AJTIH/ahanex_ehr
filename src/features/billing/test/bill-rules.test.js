import { describe, expect, it } from "vitest";
import { balanceOf, computeBill, discountPaise, fromPaise, isFullyReturned, lineAmount, paymentStatus, rateInRange, sumAmounts, toPaise } from "../rules/bill-rules.js";

describe("bill money rules", () => {
  it("works in whole paise, never in floating point", () => {
    expect(toPaise("250")).toBe(25000);
    expect(toPaise("0.10")).toBe(10);
    expect(fromPaise(5)).toBe("0.05");
    expect(lineAmount("0.10", 3)).toBe("0.30");
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
    expect(sumAmounts([])).toBe("0.00");
    expect(lineAmount("299.99", 3)).toBe("899.97");
  });

  it("allows a rate from the lowest to the highest amount, both included", () => {
    expect(rateInRange("200.00", "200.00", "300.00")).toBe(true);
    expect(rateInRange("300.00", "200.00", "300.00")).toBe(true);
    expect(rateInRange("199.99", "200.00", "300.00")).toBe(false);
    expect(rateInRange("300.01", "200.00", "300.00")).toBe(false);
  });
});

describe("discountPaise", () => {
  it("takes a percentage of the base, rounded to the nearest paisa, and a rupee amount as it is", () => {
    expect(discountPaise(50000, { type: "PERCENT", value: "10.00" })).toBe(5000);
    expect(discountPaise(50000, { type: "PERCENT", value: "12.50" })).toBe(6250);
    expect(discountPaise(33333, { type: "PERCENT", value: "10.00" })).toBe(3333); // 3333.3 -> 3333
    expect(discountPaise(33335, { type: "PERCENT", value: "10.00" })).toBe(3334); // 3333.5 -> 3334
    expect(discountPaise(50000, { type: "AMOUNT", value: "75.50" })).toBe(7550);
    expect(discountPaise(50000, null)).toBe(0);
  });
});

describe("computeBill", () => {
  it("takes the line discounts first and the bill discount from what is left", () => {
    const w = computeBill(
      [
        { rate: "250.00", quantity: 2, discount: { type: "PERCENT", value: "10.00" } },
        { rate: "300.00", quantity: 1, discount: null },
      ],
      { type: "PERCENT", value: "10.00" },
    );
    expect(w.lines).toEqual([
      { amount: "500.00", discount: "50.00", net: "450.00" },
      { amount: "300.00", discount: "0.00", net: "300.00" },
    ]);
    expect(w.gross).toBe("800.00");
    expect(w.lineDiscountTotal).toBe("50.00");
    expect(w.billDiscount).toBe("75.00"); // 10% of 750
    expect(w.total).toBe("675.00");
    expect(w.problems).toEqual([]);
  });

  it("reports a discount that is more than what it is taken from, and never goes below zero", () => {
    const w = computeBill([{ rate: "100.00", quantity: 1, discount: { type: "AMOUNT", value: "150.00" } }], { type: "AMOUNT", value: "10.00" });
    expect(w.problems).toEqual(["Line 1: the discount is more than the amount.", "The bill discount is more than the bill."]);
    expect(w.total).toBe("0.00");
  });

  it("gives the plain total when there is no discount", () => {
    expect(computeBill([{ rate: "250.00", quantity: 2 }]).total).toBe("500.00");
  });
});

describe("balances and status", () => {
  it("never goes below zero", () => {
    expect(balanceOf("500.00", "200.00")).toBe("300.00");
    expect(balanceOf("500.00", "600.00")).toBe("0.00");
  });

  it("names the payment state of a bill", () => {
    expect(paymentStatus({ status: "ACTIVE", totalAmount: "500.00", paidAmount: "0.00" })).toBe("UNPAID");
    expect(paymentStatus({ status: "ACTIVE", totalAmount: "500.00", paidAmount: "100.00" })).toBe("PART");
    expect(paymentStatus({ status: "ACTIVE", totalAmount: "500.00", paidAmount: "500.00" })).toBe("PAID");
    expect(paymentStatus({ status: "ACTIVE", totalAmount: "0.00", paidAmount: "0.00" })).toBe("NO_CHARGE");
    expect(paymentStatus({ status: "CANCELLED", totalAmount: "500.00", paidAmount: "500.00" })).toBe("CANCELLED");
  });
});

describe("isFullyReturned", () => {
  const sale = { status: "ACTIVE", hasReturns: true, totalAmount: "118.00", returnsCredited: "118.00" };
  it("is true when the returns credited the whole sale", () => {
    expect(isFullyReturned(sale)).toBe(true);
    expect(isFullyReturned({ ...sale, returnsCredited: "120.00" })).toBe(true);
  });
  it("is false for a part return, no returns, a cancelled sale or a bill without returns data", () => {
    expect(isFullyReturned({ ...sale, returnsCredited: "117.99" })).toBe(false);
    expect(isFullyReturned({ ...sale, hasReturns: false })).toBe(false);
    expect(isFullyReturned({ ...sale, status: "CANCELLED" })).toBe(false);
    expect(isFullyReturned({ status: "ACTIVE", totalAmount: "0.00" })).toBe(false);
    expect(isFullyReturned({ status: "ACTIVE", hasReturns: false, totalAmount: "100.00" })).toBe(false);
  });
});
