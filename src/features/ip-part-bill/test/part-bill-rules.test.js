import { describe, expect, it } from "vitest";
import { buildPartBill, resolveUpTo } from "../rules/part-bill-rules.js";

describe("resolveUpTo", () => {
  const base = { today: "2026-12-07", admittedOn: "2026-12-02" };
  it("keeps a real date between the admission day and today, the day itself included", () => {
    expect(resolveUpTo({ ...base, requested: "2026-12-04" })).toBe("2026-12-04");
    expect(resolveUpTo({ ...base, requested: "2026-12-02" })).toBe("2026-12-02");
    expect(resolveUpTo({ ...base, requested: "2026-12-07" })).toBe("2026-12-07");
  });
  it("falls back to today for a future date, a date before the admission, or something that is not a date (review focus 5)", () => {
    for (const requested of ["2026-12-08", "2026-12-01", "2027-01-01", "", undefined, null, "abc", "2026-02-30", "07/12/2026", "2026-13-01"]) {
      expect(resolveUpTo({ ...base, requested })).toBe("2026-12-07");
    }
  });
});

const src = (category, net, extra = {}) => ({ source: "SERVICE", category, gross: net, discount: "0.00", net, lines: [{ date: "2026-12-03", description: `${category} line`, amount: net }], ...extra });
const entry = (id, entryType, amount, status = "ACTIVE") => ({ id, entryType, amount, status });

describe("buildPartBill", () => {
  it("merges a category of the same name from two sources, whatever the capitals, and sorts by name", () => {
    const bill = buildPartBill({ sources: [src("Nursing service", "700.00", { source: "ROOM" }), src("Consulting fees", "300.00"), src("NURSING SERVICE", "100.00")], entries: [] });
    expect(bill.categories.map((c) => [c.category, c.net])).toEqual([["Consulting fees", "300.00"], ["Nursing service", "800.00"]]);
    expect(bill.categories[1].lines).toHaveLength(2);
  });

  it("totals gross, discount and net in paise without float drift", () => {
    const bill = buildPartBill({ sources: [{ ...src("A", "0.10"), gross: "0.10" }, { ...src("B", "0.20"), gross: "0.30", discount: "0.10" }], entries: [] });
    expect(bill.totals).toEqual({ gross: "0.40", discount: "0.10", net: "0.30" });
  });

  it("works out what is received and what is still payable, like the IP account", () => {
    const bill = buildPartBill({ sources: [src("Room rent", "3000.00"), src("Pharmacy", "500.00")], entries: [entry(1, "ADVANCE", "1000.00"), entry(2, "ADVANCE", "500.00"), entry(3, "PAYMENT", "200.00"), entry(4, "DISCOUNT", "100.00")] });
    expect(bill.account).toMatchObject({ netCharges: "3500.00", accountDiscount: "100.00", netPayable: "3400.00", advance: "1500.00", received: "1700.00", payable: "1700.00", credit: "0.00" });
  });

  it("shows a credit, and nothing payable, when the patient has paid more than the charges so far", () => {
    const bill = buildPartBill({ sources: [src("Room rent", "1000.00")], entries: [entry(1, "ADVANCE", "5000.00")] });
    expect(bill.account).toMatchObject({ payable: "0.00", credit: "4000.00", balance: "-4000.00" });
  });

  it("does not count a cancelled ledger entry, and takes refunded advances off what was received", () => {
    const bill = buildPartBill({ sources: [src("Room rent", "1000.00")], entries: [entry(1, "ADVANCE", "800.00"), entry(2, "ADVANCE", "900.00", "CANCELLED"), entry(3, "REFUND_ADVANCE", "100.00")] });
    expect(bill.account.advance).toBe("800.00");
    expect(bill.account.received).toBe("700.00");
    expect(bill.account.payable).toBe("300.00");
  });

  it("an admission with no charge and no money is an empty bill with zero figures", () => {
    const bill = buildPartBill({ sources: [], entries: [] });
    expect(bill.categories).toEqual([]);
    expect(bill.totals).toEqual({ gross: "0.00", discount: "0.00", net: "0.00" });
    expect(bill.account).toMatchObject({ payable: "0.00", credit: "0.00", received: "0.00" });
  });

  it("orders the lines of a category by date, then description", () => {
    const bill = buildPartBill({ sources: [{ ...src("X", "30.00"), lines: [{ date: "2026-12-05", description: "b", amount: "10.00" }, { date: "2026-12-03", description: "z", amount: "10.00" }, { date: "2026-12-03", description: "a", amount: "10.00" }] }], entries: [] });
    expect(bill.categories[0].lines.map((l) => `${l.date} ${l.description}`)).toEqual(["2026-12-03 a", "2026-12-03 z", "2026-12-05 b"]);
  });
});
