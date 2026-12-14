import { describe, expect, it } from "vitest";
import { canTransfer } from "../rules/transfer-rules.js";

const ok = { onHand: 5, quantity: 5, expired: false, sameStore: false };

describe("canTransfer", () => {
  it("allows moving up to what the source store holds", () => {
    expect(canTransfer(ok)).toBeNull();
    expect(canTransfer({ ...ok, quantity: 1 })).toBeNull();
  });

  it("refuses sending to the same store", () => {
    expect(canTransfer({ ...ok, sameStore: true })).toBe("Choose a different store to send to.");
  });

  it("refuses an expired batch (it is written off instead)", () => {
    expect(canTransfer({ ...ok, expired: true })).toBe("This batch has expired and cannot be transferred. Write it off instead.");
  });

  it("refuses more than the source store holds", () => {
    expect(canTransfer({ ...ok, quantity: 6 })).toBe("Only 5 of this batch is in the source store.");
    expect(canTransfer({ ...ok, onHand: 0, quantity: 1 })).toBe("Only 0 of this batch is in the source store.");
  });

  it("refuses a quantity below 1 or not whole", () => {
    expect(canTransfer({ ...ok, quantity: 0 })).toBe("Enter a quantity of at least 1.");
    expect(canTransfer({ ...ok, quantity: -2 })).toBe("Enter a quantity of at least 1.");
    expect(canTransfer({ ...ok, quantity: 1.5 })).toBe("Enter a quantity of at least 1.");
  });

  it("names the store problem first, then expiry, then quantity", () => {
    expect(canTransfer({ onHand: 0, quantity: 9, expired: true, sameStore: true })).toBe("Choose a different store to send to.");
    expect(canTransfer({ onHand: 0, quantity: 9, expired: true, sameStore: false })).toBe("This batch has expired and cannot be transferred. Write it off instead.");
  });
});
