import { describe, expect, it } from "vitest";
import { addAmounts, feeStateMap, normalizeAmount, resolveFee, todayInClinic } from "../rules/fee-rules";
import { formatRupees } from "../rules/format-rupees";

const row = (id, patch) => ({ id, feeType: "CONSULTATION_NEW", doctorId: null, categoryId: null, amount: "300.00", effectiveFrom: "2026-01-01", ...patch });
const DOCTOR = 4;
const STAFF = 3;
const GENERAL = 1;

describe("normalizeAmount", () => {
  it("gives two decimals and rejects anything that is not an amount", () => {
    expect(normalizeAmount("300")).toBe("300.00");
    expect(normalizeAmount(" 300.5 ")).toBe("300.50");
    expect(normalizeAmount("0")).toBe("0.00");
    expect(normalizeAmount("12500.25")).toBe("12500.25");
    for (const bad of ["", "abc", "-5", "1.234", "1,000", "300.", ".5", "123456789", null, undefined]) expect(normalizeAmount(bad), String(bad)).toBeNull();
  });
});

describe("addAmounts", () => {
  it("adds exactly, without floating point drift", () => {
    expect(addAmounts("0.10", "0.20")).toBe("0.30");
    expect(addAmounts("300.00", "100.00")).toBe("400.00");
    expect(addAmounts("99.99", "0.01")).toBe("100.00");
    expect(addAmounts("0.00", "0.00")).toBe("0.00");
  });
});

describe("resolveFee", () => {
  const ask = (rows, patch = {}) => resolveFee(rows, { feeType: "CONSULTATION_NEW", doctorId: DOCTOR, categoryId: GENERAL, onDate: "2026-06-01", ...patch });

  it("uses the clinic default when nothing more specific exists", () => {
    expect(ask([row(1, {})]).id).toBe(1);
  });

  it("prefers doctor + category, then the doctor, then the category, then the default", () => {
    const rows = [
      row(1, {}),
      row(2, { categoryId: GENERAL }),
      row(3, { doctorId: DOCTOR }),
      row(4, { doctorId: DOCTOR, categoryId: GENERAL }),
    ];
    expect(ask(rows).id).toBe(4);
    expect(ask(rows.filter((r) => r.id !== 4)).id).toBe(3);
    expect(ask(rows.filter((r) => r.id === 1 || r.id === 2)).id).toBe(2);
    expect(ask([rows[0]]).id).toBe(1);
  });

  it("ignores a row that names another doctor or another category", () => {
    const rows = [row(1, {}), row(2, { doctorId: 99 }), row(3, { categoryId: STAFF })];
    expect(ask(rows).id).toBe(1);
    expect(ask(rows, { categoryId: STAFF }).id).toBe(3);
  });

  it("gives a Staff discount: the category row of 0 wins over the default", () => {
    const rows = [row(1, {}), row(2, { categoryId: STAFF, amount: "0.00" })];
    expect(ask(rows, { categoryId: STAFF }).amount).toBe("0.00");
    expect(ask(rows, { categoryId: GENERAL }).amount).toBe("300.00");
  });

  it("uses only what was in force on the visit date, newest first", () => {
    const rows = [row(1, { effectiveFrom: "2026-01-01", amount: "300.00" }), row(2, { effectiveFrom: "2026-07-01", amount: "350.00" }), row(3, { effectiveFrom: "2026-03-01", amount: "320.00" })];
    expect(ask(rows, { onDate: "2026-02-01" }).amount).toBe("300.00");
    expect(ask(rows, { onDate: "2026-06-30" }).amount).toBe("320.00");
    expect(ask(rows, { onDate: "2026-07-01" }).amount).toBe("350.00");
    expect(ask(rows, { onDate: "2025-12-31" })).toBeNull();
  });

  it("keeps the fee types apart, and a doctor row beats an older but more general one only by specificity, not by date", () => {
    const rows = [row(1, { feeType: "CONSULTATION_REVISIT", amount: "150.00" }), row(2, { effectiveFrom: "2026-05-01", amount: "400.00" }), row(3, { doctorId: DOCTOR, effectiveFrom: "2026-01-02", amount: "500.00" })];
    expect(ask(rows, { feeType: "CONSULTATION_REVISIT" }).amount).toBe("150.00");
    expect(ask(rows).amount).toBe("500.00");
  });

  it("answers null when no fee is set", () => {
    expect(ask([])).toBeNull();
    expect(ask([row(1, { feeType: "REGISTRATION" })])).toBeNull();
  });

  it("ignores the doctor for the registration fee", () => {
    const rows = [row(1, { feeType: "REGISTRATION", amount: "100.00" })];
    expect(resolveFee(rows, { feeType: "REGISTRATION", doctorId: DOCTOR, categoryId: GENERAL, onDate: "2026-06-01" }).amount).toBe("100.00");
  });
});

describe("feeStateMap", () => {
  it("marks the newest row in force per scope Current, older ones Replaced and later ones Scheduled", () => {
    const rows = [
      row(1, { effectiveFrom: "2026-01-01" }),
      row(2, { effectiveFrom: "2026-03-01" }),
      row(3, { effectiveFrom: "2026-12-01" }),
      row(4, { doctorId: DOCTOR, effectiveFrom: "2026-02-01" }),
    ];
    const states = feeStateMap(rows, "2026-06-01");
    expect([states.get(1), states.get(2), states.get(3), states.get(4)]).toEqual(["SUPERSEDED", "CURRENT", "SCHEDULED", "CURRENT"]);
  });

  it("treats a fee starting today as already in force", () => {
    expect(feeStateMap([row(1, { effectiveFrom: "2026-06-01" })], "2026-06-01").get(1)).toBe("CURRENT");
  });
});

describe("todayInClinic", () => {
  it("is the calendar day in India, not in UTC", () => {
    expect(todayInClinic(new Date("2026-11-28T20:00:00Z"))).toBe("2026-11-29"); // already the next day at 01:30 IST
    expect(todayInClinic(new Date("2026-11-28T10:00:00Z"))).toBe("2026-11-28");
  });
});

describe("formatRupees", () => {
  it("shows rupees with Indian grouping and two decimals", () => {
    expect(formatRupees("300.00")).toBe("₹300.00");
    expect(formatRupees("12500.5")).toBe("₹12,500.50");
    expect(formatRupees("1234567.00")).toBe("₹12,34,567.00");
    expect(formatRupees("0")).toBe("₹0.00");
  });
});
