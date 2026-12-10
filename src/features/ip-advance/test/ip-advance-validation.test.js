import { describe, expect, it } from "vitest";
import { advanceSchema, cancelAdvanceSchema } from "../validations/ip-advance-validation.js";

const REQUEST = "3f1c9f0e-5b0a-4d5c-9a52-0e0c2f6a1b11";
const base = (extra = {}) => ({ cash: "10000", requestId: REQUEST, ...extra });

describe("advance validation", () => {
  it("a cash advance becomes one line and the total, with the default description", () => {
    const data = advanceSchema.parse(base());
    expect(data.lines).toEqual([{ mode: "CASH", amount: "10000.00", reference: null, bank: null, instrumentType: null, instrumentDate: null, cardLast4: null, machine: null }]);
    expect(data.total).toBe("10000.00");
    expect(data.description).toBe("Amount received towards advance");
  });

  it("a split advance becomes a line for each mode that has an amount, and the total is their sum (review focus 4)", () => {
    const data = advanceSchema.parse(
      base({
        cash: "1000.50",
        instrument: { type: "CHEQUE", amount: "2000", reference: "123456", bank: "SBI", date: "2026-12-06", ignored: "x" },
        card: { amount: "500.25", approvalNo: "A1B2C3", last4: "4321", machine: "POS-1" },
        description: " Towards surgery ",
      }),
    );
    expect(data.lines.map((l) => [l.mode, l.amount])).toEqual([["CASH", "1000.50"], ["CHQ", "2000.00"], ["CARD", "500.25"]]);
    expect(data.lines[1]).toMatchObject({ instrumentType: "CHEQUE", reference: "123456", bank: "SBI", instrumentDate: "2026-12-06" });
    expect(data.lines[2]).toMatchObject({ reference: "A1B2C3", cardLast4: "4321", machine: "POS-1" });
    expect(data.total).toBe("3500.75");
    expect(data.description).toBe("Towards surgery");
  });

  it("maps the instrument type to its ledger mode", () => {
    const mode = (type) => advanceSchema.parse(base({ cash: "", instrument: { type, amount: "10", reference: "R1", bank: "B" } })).lines[0].mode;
    expect([mode("CHEQUE"), mode("DD"), mode("TRANSFER")]).toEqual(["CHQ", "DD", "TRF"]);
  });

  it("needs at least one amount above 0, and blank or 0.00 blocks write no line", () => {
    expect(advanceSchema.safeParse(base({ cash: "" })).success).toBe(false);
    expect(advanceSchema.safeParse(base({ cash: "0.00" })).success).toBe(false);
    expect(advanceSchema.parse(base({ instrument: { type: "", amount: "0.00" }, card: { amount: "" } })).lines).toHaveLength(1);
  });

  it("a cheque / transfer amount needs its type, number and bank; a card amount needs its approval number and 4 digits at most", () => {
    const bad = (extra) => advanceSchema.safeParse(base(extra)).success;
    expect(bad({ instrument: { amount: "100", reference: "1", bank: "B" } })).toBe(false);
    expect(bad({ instrument: { type: "DD", amount: "100", bank: "B" } })).toBe(false);
    expect(bad({ instrument: { type: "DD", amount: "100", reference: "1" } })).toBe(false);
    expect(bad({ card: { amount: "100" } })).toBe(false);
    expect(bad({ card: { amount: "100", approvalNo: "A1", last4: "12" } })).toBe(false);
    expect(bad({ card: { amount: "100", approvalNo: "A1", last4: "1234" } })).toBe(true);
    expect(bad({ card: { amount: "100", approvalNo: "A1" } })).toBe(true);
  });

  it("money must be rupees and paise", () => {
    expect(advanceSchema.safeParse(base({ cash: "abc" })).success).toBe(false);
    expect(advanceSchema.safeParse(base({ cash: "-5" })).success).toBe(false);
    expect(advanceSchema.safeParse(base({ cash: "10.123" })).success).toBe(false);
  });

  it("never keeps a card number, expiry or name on card (review focus 5)", () => {
    const data = advanceSchema.parse(base({ cash: "", card: { amount: "100", approvalNo: "A1", last4: "1234", cardNumber: "4111111111111111", number: "4111111111111111", expiry: "12/29", nameOnCard: "A B" } }));
    const kept = JSON.stringify(data);
    expect(kept).not.toMatch(/4111111111111111|12\/29|A B/);
    expect(data.lines[0].cardLast4).toBe("1234");
  });

  it("needs the one-time request id of the form", () => {
    expect(advanceSchema.safeParse({ cash: "100" }).success).toBe(false);
    expect(advanceSchema.safeParse(base({ requestId: "not-a-uuid" })).success).toBe(false);
  });

  it("cancelling needs a reason", () => {
    expect(cancelAdvanceSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(cancelAdvanceSchema.parse({ reason: " Wrong patient " }).reason).toBe("Wrong patient");
  });
});
