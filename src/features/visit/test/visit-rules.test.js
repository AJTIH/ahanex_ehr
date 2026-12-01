import { describe, expect, it } from "vitest";
import { addDays, daysBetween, fromPaise, isFreeRevisit, lowestFreeToken, nowMinutesInClinic, overLimitToken, paymentStatus, sumAmounts, toPaise } from "../rules/visit-rules";
import { bookVisitSchema, consultationSchema, paymentSchema, quoteSchema } from "../validations/visit-validation";

describe("money in paise", () => {
  it("converts exactly and sums without drift", () => {
    expect(toPaise("300.50")).toBe(30050);
    expect(toPaise("0")).toBe(0);
    expect(toPaise("12.5")).toBe(1250);
    expect(fromPaise(30050)).toBe("300.50");
    expect(fromPaise(5)).toBe("0.05");
    expect(sumAmounts(["0.10", "0.20", "300.00"])).toBe("300.30");
    expect(sumAmounts([])).toBe("0.00");
  });
});

describe("dates", () => {
  it("counts whole days and adds days across months", () => {
    expect(daysBetween("2026-11-28", "2026-12-05")).toBe(7);
    expect(daysBetween("2026-12-05", "2026-11-28")).toBe(-7);
    expect(addDays("2026-11-28", 3)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("reads the clock in India time", () => {
    expect(nowMinutesInClinic(new Date("2026-12-01T05:00:00Z"))).toBe(10 * 60 + 30);
    expect(nowMinutesInClinic(new Date("2026-12-01T18:31:00Z"))).toBe(0 * 60 + 1); // just after midnight in India
  });
});

describe("tokens", () => {
  it("gives the lowest token nobody holds, so a cancelled visit's number comes back", () => {
    expect(lowestFreeToken([], 30)).toBe(1);
    expect(lowestFreeToken([1, 2, 3], 30)).toBe(4);
    expect(lowestFreeToken([1, 3, 4], 30)).toBe(2);
    expect(lowestFreeToken([2, 3], 30)).toBe(1);
  });

  it("answers null when every token up to the limit is held", () => {
    expect(lowestFreeToken([1, 2, 3], 3)).toBeNull();
    expect(lowestFreeToken([], 0)).toBeNull();
  });

  it("gives a token beyond the limit one more than the highest, never one already held", () => {
    expect(overLimitToken([1, 2, 3], 3)).toBe(4);
    expect(overLimitToken([1, 2, 3, 4, 5], 3)).toBe(6);
    expect(overLimitToken([], 30)).toBe(31);
  });
});

describe("isFreeRevisit", () => {
  const base = { visitType: "REVISIT", freeDays: 7, lastVisitDate: "2026-11-25", visitDate: "2026-12-01" };

  it("is free within the window, including its last day, and not after", () => {
    expect(isFreeRevisit(base)).toBe(true);
    expect(isFreeRevisit({ ...base, lastVisitDate: "2026-11-24" })).toBe(true); // 7 days
    expect(isFreeRevisit({ ...base, lastVisitDate: "2026-11-23" })).toBe(false); // 8 days
  });

  it("is never free when the rule is off, for a new patient, or with no earlier visit to this doctor", () => {
    expect(isFreeRevisit({ ...base, freeDays: 0 })).toBe(false);
    expect(isFreeRevisit({ ...base, visitType: "NEW" })).toBe(false);
    expect(isFreeRevisit({ ...base, lastVisitDate: null })).toBe(false);
    expect(isFreeRevisit({ ...base, lastVisitDate: "2026-12-05" })).toBe(false); // a "last visit" in the future
  });
});

describe("paymentStatus", () => {
  it("says what the payments so far cover", () => {
    expect(paymentStatus("400.00", "0.00")).toBe("UNPAID");
    expect(paymentStatus("400.00", "150.00")).toBe("PART");
    expect(paymentStatus("400.00", "400.00")).toBe("PAID");
    expect(paymentStatus("0.00", "0.00")).toBe("NO_CHARGE");
  });
});

describe("paymentSchema", () => {
  it("takes cash with no reference, and cleans the amount", () => {
    expect(paymentSchema.parse({ mode: "CASH", amount: " 400 " })).toEqual({ mode: "CASH", amount: "400.00", reference: null });
  });

  it("needs the transaction or approval number for UPI and card", () => {
    const upi = paymentSchema.safeParse({ mode: "UPI", amount: "400" });
    expect(upi.success).toBe(false);
    expect(upi.error.issues[0].message).toBe("Enter the transaction or approval number.");
    expect(paymentSchema.parse({ mode: "CARD", amount: "400", reference: "AP1234" }).reference).toBe("AP1234");
  });

  it("refuses a zero, negative or oversized amount and an unknown mode", () => {
    for (const amount of ["0", "0.00", "-5", "abc", "", "1.234"]) expect(paymentSchema.safeParse({ mode: "CASH", amount }).success, amount).toBe(false);
    expect(paymentSchema.safeParse({ mode: "CHEQUE", amount: "100" }).success).toBe(false);
  });
});

describe("consultationSchema and friends", () => {
  const valid = { doctorId: "4", visitDate: "2026-12-01", sessionId: "1" };

  it("defaults to no slot, no over-limit and no payments", () => {
    expect(consultationSchema.parse(valid)).toEqual({ doctorId: 4, visitDate: "2026-12-01", sessionId: 1, slotStart: null, tokenNo: null, appointmentId: null, overLimit: false, payments: [] });
  });

  it("takes a slot time and payments, and refuses a bad time or too many payments", () => {
    expect(consultationSchema.parse({ ...valid, slotStart: "10:30", payments: [{ mode: "CASH", amount: "100" }] }).payments).toHaveLength(1);
    expect(consultationSchema.safeParse({ ...valid, slotStart: "25:00" }).success).toBe(false);
    expect(consultationSchema.safeParse({ ...valid, payments: Array.from({ length: 6 }, () => ({ mode: "CASH", amount: "1" })) }).success).toBe(false);
  });

  it("needs the patient to book a visit for an existing patient", () => {
    expect(bookVisitSchema.safeParse(valid).success).toBe(false);
    expect(bookVisitSchema.parse({ ...valid, patientId: 7 }).patientId).toBe(7);
  });

  it("needs a patient or a category to quote", () => {
    expect(quoteSchema.safeParse({ doctorId: 4, visitDate: "2026-12-01" }).success).toBe(false);
    expect(quoteSchema.parse({ doctorId: 4, visitDate: "2026-12-01", categoryId: 1 }).withRegistration).toBe(false);
    expect(quoteSchema.parse({ doctorId: 4, visitDate: "2026-12-01", patientId: 7 }).patientId).toBe(7);
  });
});
