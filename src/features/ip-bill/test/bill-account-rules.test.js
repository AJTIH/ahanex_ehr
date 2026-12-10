import { describe, expect, it } from "vitest";
import { cancelBreaksLedger, computeAccount, fromPaise, toPaise } from "../rules/bill-account-rules.js";
import { authSchema, discountSchema, receiptSchema, refundSchema } from "../validations/ip-bill-validation.js";

const cats = [{ category: "Room rent", gross: "3000.00", discount: "200.00", net: "2800.00" }, { category: "Pharmacy", gross: "500.00", discount: "0.00", net: "500.00" }];
const e = (id, entryType, amount, status = "ACTIVE") => ({ id, entryType, amount, status });

describe("money in paise", () => {
  it("converts both ways, negatives included", () => {
    expect(toPaise("12.35")).toBe(1235);
    expect(fromPaise(1235)).toBe("12.35");
    expect(fromPaise(-5)).toBe("-0.05");
  });
});

describe("computeAccount", () => {
  it("adds the categories, takes the account discount and the money received", () => {
    const a = computeAccount(cats, [e(1, "ADVANCE", "1000.00"), e(2, "DISCOUNT", "100.00"), e(3, "PAYMENT", "500.00")]);
    expect(a).toMatchObject({ gross: "3500.00", lineDiscount: "200.00", charges: "3300.00", netPayable: "3200.00", received: "1500.00", balance: "1700.00", maxPayment: "1700.00", refundable: "0.00" });
  });
  it("a credit shows as negative balance and can be refunded", () => {
    const a = computeAccount(cats, [e(1, "ADVANCE", "4000.00")]);
    expect(a.balance).toBe("-700.00");
    expect(a.refundable).toBe("700.00");
    expect(computeAccount(cats, [e(1, "ADVANCE", "4000.00"), e(2, "REFUND_ADVANCE", "700.00")]).balance).toBe("0.00");
  });
  it("a deposit is held apart until adjusted or refunded; an adjustment counts as received", () => {
    const a = computeAccount(cats, [e(1, "DEPOSIT", "2000.00"), e(2, "DEPOSIT_ADJUST", "1500.00")]);
    expect(a.depositHeld).toBe("500.00");
    expect(a.received).toBe("1500.00");
    expect(computeAccount(cats, [e(1, "DEPOSIT", "2000.00"), e(2, "REFUND_DEPOSIT", "2000.00")]).depositHeld).toBe("0.00");
  });
  it("leaves cancelled entries out, and the discount cannot pass what is owed", () => {
    const a = computeAccount(cats, [e(1, "ADVANCE", "1000.00", "CANCELLED")]);
    expect(a.received).toBe("0.00");
    expect(a.discountable).toBe("3300.00");
  });
});

describe("cancelBreaksLedger", () => {
  it("refuses cancelling a deposit that was already adjusted, allows a free receipt", () => {
    const entries = [e(1, "DEPOSIT", "1000.00"), e(2, "DEPOSIT_ADJUST", "1000.00"), e(3, "ADVANCE", "100.00")];
    expect(cancelBreaksLedger(cats, entries, 1)).toBe(true);
    expect(cancelBreaksLedger(cats, entries, 3)).toBe(false);
  });
});

describe("validation", () => {
  it("a receipt needs an amount and, for UPI or card, a transaction number", () => {
    expect(receiptSchema.safeParse({ type: "ADVANCE", amount: "500", mode: "CASH" }).success).toBe(true);
    expect(receiptSchema.safeParse({ type: "ADVANCE", amount: "500", mode: "UPI" }).success).toBe(false);
    expect(receiptSchema.safeParse({ type: "ADVANCE", amount: "0", mode: "CASH" }).success).toBe(false);
    expect(receiptSchema.safeParse({ type: "REFUND", amount: "5", mode: "CASH" }).success).toBe(false);
  });
  it("a refund and a discount need a reason", () => {
    expect(refundSchema.safeParse({ source: "DEPOSIT", amount: "50", mode: "CASH", reason: "" }).success).toBe(false);
    expect(discountSchema.safeParse({ amount: "50", reason: "Staff" }).success).toBe(true);
    expect(discountSchema.safeParse({ amount: "50", reason: "" }).success).toBe(false);
  });
  it("an authorization needs the insurer and the policy; the approved amount may be blank", () => {
    expect(authSchema.parse({ insurer: "Star", policyNo: "P1", approvedAmount: "", status: "PENDING" }).approvedAmount).toBeNull();
    expect(authSchema.safeParse({ insurer: "", policyNo: "P1", status: "PENDING" }).success).toBe(false);
  });
});

describe("cancelBreaksLedger with several entries (an advance)", () => {
  it("cancelling all the entries of an advance that was refunded breaks the ledger; one that was not does not", () => {
    const ledger = [e(1, "ADVANCE", "1000.00"), e(2, "ADVANCE", "2000.00"), e(3, "REFUND_ADVANCE", "500.00")];
    expect(cancelBreaksLedger(cats, ledger, [1, 2])).toBe(true);
    expect(cancelBreaksLedger(cats, [e(1, "ADVANCE", "1000.00"), e(2, "ADVANCE", "2000.00")], [1, 2])).toBe(false);
    expect(cancelBreaksLedger(cats, ledger, 1)).toBe(false); // a single id still works: 2000 left covers the 500 refund
  });
});
